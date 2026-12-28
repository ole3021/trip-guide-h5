import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";

// Consume the exact version of the producer's browser-safe reader. Never use
// uncommitted sources from a sibling checkout, or the tip of a moving branch.
const revision = "e58239b2c47008578f0ef7ee559cd1f8927ba988";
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
for (const file of ["guide", "reader", "contract", "schedule", "evidence", "public", "gazetteer"]) {
  await writeFile(".local/reader/" + file + ".ts", git(dir, "show", revision + ":src/" + file + ".ts"));
}
const bundle = await Bun.build({
  entrypoints: ["./src/app.js"],
  target: "browser",
  format: "iife",
  minify: true,
});
if (!bundle.success) throw new AggregateError(bundle.logs, "Browser bundle failed");
const script = await bundle.outputs[0].text();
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
const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>Trip Guide</title>
<link rel="icon" href="data:,">
<style>${await readFile("src/style.css", "utf8")}</style>
</head>
<body>
<!-- Third-party notices
${licenses.join("\n")} -->
<svg aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden"><defs>${symbols.join("")}</defs></svg>
<div id="page"></div>
<dialog id="overlay" aria-labelledby="section-title"></dialog>
<div id="toast" aria-live="polite" aria-atomic="true" hidden></div>
<input type="file" id="file" accept=".json,application/json" hidden>
<noscript>请开启 JavaScript 查看这份指南。</noscript>
<script type="application/json" id="guide">__TRIP_GUIDE_JSON__</script>
<script type="application/json" id="snapshot">null</script>
<script>${script.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>`;
await mkdir("dist", { recursive: true });
await writeFile("dist/template.html", html);
