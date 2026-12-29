import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";

// Consume the exact version of the producer's browser-safe reader. Never use
// uncommitted sources from a sibling checkout, or the tip of a moving branch.
const revision = "c502e0ff63ee37205fdfc4dc07577cfec510cfc4";
const upstream = "https://github.com/ole3021/trip-guide.git";
const cache = ".local/upstream";
function git(dir, ...args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function pinned(dir) {
  if (!existsSync(dir)) return false;
  try {
    return git(dir, "rev-parse", "--verify", revision + "^{commit}").trim() === revision;
  } catch {
    return false;
  }
}
await mkdir(".local/reader", { recursive: true });
const dir = pinned("../trip-guide") ? "../trip-guide" : cache;
if (!pinned(dir)) {
  execFileSync("git", ["init", "--bare", "--quiet", cache]);
  git(cache, "fetch", "--depth=1", upstream, revision);
}
for (const file of [
  "guide",
  "reader",
  "contract",
  "schedule",
  "evidence",
  "public",
  "gazetteer",
  "findings",
  "publication-check",
]) {
  await writeFile(".local/reader/" + file + ".ts", git(dir, "show", revision + ":src/" + file + ".ts"));
}
async function bundle(entry) {
  const build = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "iife",
    minify: true,
  });
  if (!build.success) throw new AggregateError(build.logs, "Browser bundle failed");
  return build.outputs[0].text();
}
const script = await bundle("./src/local.js");
const icons = (await readFile("src/icons.txt", "utf8")).trim().split(/\s+/);
const symbols = await Promise.all(
  icons.map(async (name) => {
    const xml = await readFile("node_modules/@tabler/icons/icons/outline/" + name + ".svg", "utf8");
    return (
      '<symbol id="icon-' +
      name +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      xml.slice(xml.indexOf(">") + 1, xml.lastIndexOf("</svg>")) +
      "</symbol>"
    );
  }),
);
const licenses = await Promise.all(
  ["@tabler/icons", "gcoord", "zod"].map(async (name) => {
    return name + "\n" + (await readFile("node_modules/" + name + "/LICENSE", "utf8"));
  }),
);
licenses.push(await readFile("scripts/qr-license.txt", "utf8"));
const css = await readFile("src/style.css", "utf8");
function template(online, script) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow,noarchive">
<title>Trip Guide</title>
<link rel="icon" href="data:,">
<style>${css}</style>
</head>
<body>
<!-- Third-party notices
${licenses.join("\n")} -->
<svg aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden"><defs>${symbols.join("")}</defs></svg>
<div id="page">${online ? '<main class="link-status" role="status"><small>TRIP GUIDE</small><h1>正在打开旅行指南…</h1></main>' : ""}</div>
<dialog id="overlay" aria-labelledby="section-title"></dialog>
<div id="toast" aria-live="polite" aria-atomic="true" hidden></div>
${online ? "" : '<input type="file" id="file" accept=".json,application/json" hidden>'}
<noscript>请开启 JavaScript 查看这份指南。</noscript>
<script type="application/json" id="guide">${online ? "null" : "__TRIP_GUIDE_JSON__"}</script>
<script type="application/json" id="snapshot">null</script>
${online ? `<script defer src="${script}"></script>` : `<script>${script.replace(/<\/script/gi, "<\\/script")}</script>`}
</body>
</html>`;
}
await mkdir("dist", { recursive: true });
await writeFile("dist/template.html", template(false, script));

await import("./schema.js");

const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const online = await bundle("./src/online.js");
const asset = "/reader-" + hash(online) + ".js";
const index = template(true, asset);
const sw = (await readFile("src/sw.js", "utf8"))
  .replace("__VERSION__", hash(index))
  .replace("__SCRIPT__", asset);
await rm("dist/site", { force: true, recursive: true });
await mkdir("dist/site");
await Promise.all([
  writeFile("dist/site/index.html", index),
  writeFile("dist/site" + asset, online),
  writeFile("dist/site/sw.js", sw),
  copyFile("src/_headers", "dist/site/_headers"),
  copyFile("src/maps/suzhou.json", "dist/site/suzhou.json"),
]);
