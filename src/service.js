import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { guideSchema } from "./reader.js";

const maxBytes = 2 * 1024 * 1024;
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

class GuideError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function guideFile(path) {
  // Inclusive end reads one extra byte to detect an oversized local file.
  return createReadStream(path, { end: maxBytes });
}

async function readGuide(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    // Drain oversized requests without buffering them so the client receives the 413.
    if (size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) throw new GuideError(413, "指南文件不能超过 2 MiB。");
  const bytes = Buffer.concat(chunks);
  let guide;
  try {
    guide = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    guideSchema.parse(guide);
  } catch {
    throw new GuideError(400, "请选择由 Trip Guide 生成的有效第 3 版 guide.json。");
  }

  // The producer hashes the original field order. Schema parsing can reorder fields.
  const { version, ...data } = guide;
  if (createHash("sha256").update(JSON.stringify(data)).digest("hex") !== version) {
    throw new GuideError(400, "指南内容与版本不符，请使用原始 guide.json。");
  }
  return { bytes, guide };
}

export async function startGuideServer({ directory, template, sample, files = [], port = 0 }) {
  const parts = template.split("__TRIP_GUIDE_JSON__");
  if (parts.length !== 2) throw new Error("Expected one guide placeholder in the HTML template.");
  await mkdir(directory, { recursive: true, mode: 0o700 });

  async function load(version) {
    try {
      const { guide } = await readGuide(guideFile(join(directory, version + ".json")));
      if (guide.version !== version) throw new Error("Unexpected stored version.");
      return guide;
    } catch (error) {
      if (error.code === "ENOENT") throw new GuideError(404, "本机没有这份指南。");
      throw new GuideError(500, "本机的指南文件无法读取或校验失败。");
    }
  }

  async function save(stream) {
    const { bytes, guide } = await readGuide(stream);
    const path = join(directory, guide.version + ".json");
    try {
      await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      await load(guide.version);
    }
    return "/g/" + guide.version;
  }

  const home = await save(guideFile(sample));
  const paths = [];
  for (const file of files) paths.push(await save(guideFile(file)));

  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Security-Policy", policy);
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    function json(status, data) {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(data));
    }

    try {
      const { host, origin } = request.headers;
      const { port } = server.address();
      if (host !== "127.0.0.1:" + port && host !== "localhost:" + port) {
        return json(403, { error: "仅支持本机访问。" });
      }

      if (request.method === "POST" && request.url === "/guides") {
        if (
          (origin !== undefined && origin !== "http://" + host) ||
          request.headers["sec-fetch-site"] === "cross-site"
        ) {
          return json(403, { error: "请在本机阅读器内导入指南。" });
        }
        const type = request.headers["content-type"]?.split(";")[0].trim().toLowerCase();
        if (type !== "application/json") return json(415, { error: "请选择 JSON 文件。" });
        return json(200, { url: await save(request) });
      }

      const path = request.url === "/" ? home : request.url;
      const match = /^\/g\/([a-f0-9]{64})$/.exec(path);
      if (request.method !== "GET" || !match) return json(404, { error: "找不到此页面。" });
      const guide = await load(match[1]);
      const data = JSON.stringify(guide).replaceAll("<", "\\u003c");
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(parts[0] + data + parts[1]);
    } catch (error) {
      if (error instanceof GuideError) return json(error.status, { error: error.message });
      json(500, { error: "本机无法保存指南，请检查目录权限和磁盘空间。" });
    }
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  return { server, origin, urls: paths.map((path) => origin + path) };
}
