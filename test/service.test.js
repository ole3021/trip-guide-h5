import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { startGuideServer } from "../src/service.js";

const sample = "fixtures/suzhou.json";
const original = await readFile(sample, "utf8");
const suzhou = JSON.parse(original);
const template = '<script type="application/json" id="guide">__TRIP_GUIDE_JSON__</script>';

function revised(changes) {
  const { version, ...data } = { ...suzhou, ...changes };
  return { ...data, version: createHash("sha256").update(JSON.stringify(data)).digest("hex") };
}

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "trip-guide-h5-"));
  const directory = join(root, "guides");
  const servers = [];
  t.after(async () => {
    for (const server of servers) {
      if (server.listening) await new Promise((resolve) => server.close(resolve));
    }
    await rm(root, { recursive: true, force: true });
  });
  async function start(files) {
    const service = await startGuideServer({ directory, template, sample, files });
    servers.push(service.server);
    return service;
  }
  return { root, directory, start };
}

function post(origin, body, headers) {
  return fetch(origin + "/guides", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8", Origin: origin, ...headers },
    body,
  });
}

async function page(url) {
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(response.headers.get("content-security-policy"), /connect-src 'self'/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const html = await response.text();
  const data = html.match(/^<script type="application\/json" id="guide">([^<]+)<\/script>$/);
  assert.ok(data);
  return JSON.parse(data[1]);
}

test("startup imports local files, serves the sample at / and keeps every version after restart", async (t) => {
  const { root, directory, start } = await setup(t);
  const file = join(root, "guide.json");
  const guide = revised({ title: "另一份指南" });
  await writeFile(file, JSON.stringify(guide));
  const { server, origin, urls } = await start([file, sample]);
  assert.equal(server.address().address, "127.0.0.1");
  assert.deepEqual(urls, [origin + "/g/" + guide.version, origin + "/g/" + suzhou.version]);
  assert.deepEqual(await page(origin + "/"), suzhou);
  assert.deepEqual(await page(urls[0]), guide);
  assert.deepEqual(await page(urls[1]), suzhou);
  assert.equal(await readFile(join(directory, suzhou.version + ".json"), "utf8"), original);
  await new Promise((resolve) => server.close(resolve));
  const restarted = await start();
  assert.deepEqual(await page(restarted.origin + "/g/" + guide.version), guide);
});

test("import preserves input bytes, embeds text safely and never overwrites a saved version", async (t) => {
  const { start, directory } = await setup(t);
  const { origin } = await start();
  const guide = revised({ title: "苏州 <3 $& $$ $' __TRIP_GUIDE_JSON__" });
  const body = JSON.stringify(guide, null, 2) + "\n";
  const url = "/g/" + guide.version;
  for (const content of [body, JSON.stringify(guide)]) {
    const response = await post(origin, content);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { url });
  }
  const saved = join(directory, guide.version + ".json");
  assert.equal(await readFile(saved, "utf8"), body);
  assert.equal(JSON.stringify(await page(origin + url)), JSON.stringify(guide));

  await writeFile(saved, original);
  assert.equal((await fetch(origin + url)).status, 500);
  assert.equal((await post(origin, body)).status, 500);
  assert.equal(await readFile(saved, "utf8"), original);
});

test("imports internationalized public sources and rejects local sources", async (t) => {
  const { start, directory } = await setup(t);
  const { origin } = await start();
  const withHost = (host) => {
    const sources = structuredClone(suzhou.sources);
    sources[0].url = "https://" + host + "/参观须知";
    return revised({ sources });
  };
  const guide = withHost("博物馆.中国");
  const response = await post(origin, JSON.stringify(guide));
  assert.equal(response.status, 200);
  const { url } = await response.json();
  assert.deepEqual(await page(origin + url), guide);
  for (const host of ["localhost", "127.0.0.1", "private.lan", "private.home.arpa", "内网.local"]) {
    const rejected = await post(origin, JSON.stringify(withHost(host)));
    assert.equal(rejected.status, 400, host);
  }
  assert.deepEqual((await readdir(directory)).sort(), [suzhou.version + ".json", guide.version + ".json"].sort());
});

test("invalid JSON, stale digests, broken references and private fields are never stored", async (t) => {
  const { directory, start } = await setup(t);
  const { origin } = await start();
  const groups = structuredClone(suzhou.groups);
  groups[0].selected.push("missing");
  for (const body of [
    "{",
    JSON.stringify({ ...suzhou, title: "修改后未更新版本" }),
    JSON.stringify(revised({ schemaVersion: 2 })),
    JSON.stringify(revised({ groups })),
    JSON.stringify(revised({ notes: "不在公开指南内的字段" })),
    JSON.stringify(revised({ title: "</script>" })),
  ]) {
    const response = await post(origin, body);
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error);
  }
  assert.equal((await post(origin, "游".repeat(700000))).status, 413);
  assert.deepEqual(await readdir(directory), [suzhou.version + ".json"]);
});

test("only local pages and JSON imports are exposed", async (t) => {
  const { start, directory } = await setup(t);
  const { origin } = await start();
  const body = JSON.stringify(revised({ title: "本机导入" }));
  const status = await new Promise((resolve, reject) => {
    get(origin, { headers: { Host: "other.example" } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject);
  });
  assert.equal(status, 403);
  assert.equal((await post(origin, body, { Origin: "https://other.example" })).status, 403);
  assert.equal((await post(origin, body, { "Content-Type": "text/plain" })).status, 415);
  assert.deepEqual(await readdir(directory), [suzhou.version + ".json"]);
  for (const path of ["/guides", "/server.js", "/g/invalid", "/g/" + "a".repeat(64), "/?id=1"]) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
});
