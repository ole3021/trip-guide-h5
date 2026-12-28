import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { launch } from "./harness.mjs";
import { guideSchema } from "../src/reader.js";

const sample = JSON.parse(await readFile("fixtures/suzhou.json", "utf8"));
const { browser, origin, directory, close } = await launch();
const errors = [];
function monitor(page) {
  page.setDefaultTimeout(4500);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) errors.push(r.url());
  });
}
function controller(page) {
  const button = (id) => page.locator('[data-action="' + id + '"]:visible').last();
  async function press(...ids) {
    for (const id of ids) await button(id).click();
  }
  const list = () => page.locator("[data-row]").evaluateAll((items) => items.map((item) => item.dataset.row));
  const dialog = page.locator("#overlay[open]");
  return { press, button, list, dialog };
}
async function journey(width) {
  const page = await browser.newPage({
    viewport: { width, height: width === 320 ? 660 : 790 },
    isMobile: width < 840,
    hasTouch: width < 840,
    reducedMotion: width === 320 ? "reduce" : "no-preference",
    acceptDownloads: true,
  });
  monitor(page);
  const { press, button, list, dialog } = controller(page);
  const second = ["visit", "exhibit", "afternoon"];
  await page.goto(origin);
  await press("detail:listen", "locate:pingtan");
  await page.locator("#spot-map [data-place=subo]").click();
  assert.match(await page.locator("#spot-location").innerText(), /苏州博物馆/);
  await press("back", "choices:listen", "replace:listen:exhibit");
  assert.deepEqual(await list(), second);
  assert.match(await page.locator(".entries").innerText(), /16:30/);
  assert.doesNotMatch(await page.locator("#reading").innerText(), /13:30|听两小时|购票/);
  await press("prep");
  assert.doesNotMatch(await dialog.innerText(), /13:30|购票/);
  assert.match(await dialog.textContent(), /两晚住在哪里/);
  await press("close", "view:map");
  await page.locator("#street [data-place=pingtan]").click();
  assert.equal(await dialog.locator(".candidate").count(), 2);
  await press("close", "view:list", "options", "edit", "up:exhibit", "done");
  assert.deepEqual(await list(), ["exhibit", "visit", "afternoon"]);
  await press("day:0", "pool");
  assert.equal(await dialog.locator('[data-action^="replace:"]').count(), 0);
  await press("pending:night");
  assert.match(await dialog.innerText(), /开航/);
  await press("add:night:");
  assert.match(await page.locator(".entries").innerText(), /待核实/);
  await press("day:2", "options", "clear", "confirm:clear", "share");
  assert.match(await dialog.innerText(), /留空/);
  assert.match(await dialog.innerText(), /待核实/);
  const preview = await dialog.locator("a[target]").getAttribute("href");
  assert.ok(preview.startsWith(origin + "/g/" + sample.version + "#v=" + sample.version + "&s="));
  const code = await dialog.locator(".sharecode strong").innerText();
  const download = page.waitForEvent("download");
  await press("download");
  const path = join(directory, "snapshot.html");
  await (await download).saveAs(path);
  for (const url of [preview, pathToFileURL(path).href]) {
    const offline = url.startsWith("file:");
    const friend = await browser.newPage({ offline, reducedMotion: "reduce" });
    monitor(friend);
    await friend.goto(url);
    const reader = controller(friend);
    await reader.button("detail:night").waitFor();
    assert.deepEqual(await reader.list(), ["dusk", "night"]);
    await reader.press("day:1");
    assert.deepEqual(await reader.list(), ["exhibit", "visit", "afternoon"]);
    await reader.press("day:2");
    assert.deepEqual(await reader.list(), []);
    await reader.press("restore", "confirm:restore");
    assert.deepEqual(await reader.list(), ["farewell"]);
    await reader.press("options", "revert", "confirm:revert");
    assert.deepEqual(await reader.list(), []);
    await friend.close();
  }
  await press("close", "options", "reset", "confirm:reset", "share", "import");
  await page.locator("#code").fill("000");
  await page.locator("#redeem button").click();
  assert.ok(await page.locator("#error").innerText());
  await page.locator("#code").fill(code);
  await page.locator("#redeem button").click();
  await press("applycode", "day:1");
  assert.deepEqual(await list(), ["exhibit", "visit", "afternoon"]);
  await press("detail:visit", "remove:visit");
  assert.match(await page.locator("#toast").innerText(), /预约/);
  await press("undo");
  assert.deepEqual(await list(), ["exhibit", "visit", "afternoon"]);
  await page.goto(origin + "/#v=wrong&s=" + code);
  await page.locator("#overlay[data-kind=error]").waitFor();
  await press("close");
  assert.deepEqual(await list(), ["exhibit", "visit", "afternoon"]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.close();
  console.log(width, "map, edit, pending, share, offline, restore, invalid URL passed");
}

function fixture(mode) {
  const { version, ...g } = structuredClone(sample);
  g.title = "两天慢慢走，看看河边的日常和老城清晨的倒影";
  g.mode = mode;
  g.example = false;
  if (mode === "day") g.dayCount = 3;
  for (const group of g.groups) {
    delete group.date;
    group.unordered = mode === "free";
  }
  for (const a of g.arrangements) {
    delete a.announcement;
    delete a.session;
    delete a.suggested;
    if (a.booking) {
      a.booking = { basis: "user", ...(mode === "day" ? { window: a.booking.window } : {}) };
      a.idea = "预约范围为仅限本人。" + a.idea;
    }
  }
  g.sources = g.sources.filter((s) => g.activities.some((a) => a.facts.some((f) => f.sourceId === s.id)));
  for (const p of g.places) delete p.point;
  const full = { ...g, version: createHash("sha256").update(JSON.stringify(g)).digest("hex") };
  guideSchema.parse(full);
  return full;
}
async function imports() {
  const page = await browser.newPage({ viewport: { width: 375, height: 780 }, reducedMotion: "reduce" });
  monitor(page);
  const { press, dialog } = controller(page);
  const openFile = async (g) => {
    await page
      .locator("#file")
      .setInputFiles({
        name: "guide.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(g)),
      });
  };
  await page.goto(origin);
  await openFile({ ...sample, groups: [] });
  await page.locator("#toast:not([hidden])").waitFor();
  assert.equal(page.url(), origin + "/");
  for (const mode of ["day", "area", "free"]) {
    const g = fixture(mode);
    await openFile(g);
    await page.waitForURL(origin + "/g/" + g.version);
    assert.equal(await page.locator("h1").innerText(), g.title);
    await press("day:1");
    assert.doesNotMatch(await page.locator(".datebar").innerText(), /月|周六/);
    assert.match(await page.locator("[data-row=visit]").innerText(), /原预约/);
    await press("detail:visit");
    assert.match(await dialog.textContent(), /仅限本人/);
    assert.match(await dialog.textContent(), /暂无可靠坐标/);
    await press("close", "view:map");
    assert.equal(await page.locator(".mapline").count(), 5);
    await press("view:list", "options", "edit");
    assert.equal(await page.locator(".grip").count(), mode === "free" ? 0 : 3);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await press("done");
  }
  await page.close();
  console.log("local upload, invalid guide, undated days, area and free lists passed");
}
try {
  await imports();
  for (const width of [320, 390, 1024]) await journey(width);
} finally {
  await close();
  assert.deepEqual(errors, []);
}
