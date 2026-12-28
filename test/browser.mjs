import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { launch } from "./harness.mjs";
import { guideSchema } from "../src/reader.js";
import { encode } from "../src/share.js";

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

function fixture(mode, customize) {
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
  customize?.(g);
  const full = { ...g, version: createHash("sha256").update(JSON.stringify(g)).digest("hex") };
  guideSchema.parse(full);
  return full;
}
async function snapshots(width) {
  const mobile = width < 840;
  const page = await browser.newPage({
    viewport: { width, height: mobile ? 600 : 760 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  monitor(page);
  const { button, list, dialog } = controller(page);
  const act = async (...ids) => {
    for (const id of ids) {
      if (mobile) await button(id).tap();
      else await button(id).click();
    }
  };
  async function open(guide) {
    const res = await fetch(origin + "/guides", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(guide),
    });
    assert.equal(res.status, 200);
    await page.goto(origin + (await res.json()).url);
  }
  for (const mode of ["area", "free"]) {
    const guide = fixture(mode, (g) => {
      g.groups[1].title = "午后听评弹与拍水巷";
    });
    await open(guide);
    await act("day:1", "detail:listen", "remove:listen");
    const name = await page.locator(".daytitle h2").innerText();
    assert.doesNotMatch(name, /评弹/);
    assert.equal(await button("day:1").locator(".dd").innerText(), name);
    for (const panel of ["overview", "prep", "share"]) {
      await act(panel);
      const label = dialog.locator(panel === "prep" ? ".modbody > h3" : ".rowtitle").nth(1);
      assert.ok((await label.innerText()).includes(name));
      await act("close");
    }
    await act("original");
    assert.match(await dialog.locator(".rowtitle").nth(1).innerText(), /评弹/);
    await act("close", "share", "import");
    const rows = guide.groups.map((group) => group.selected);
    rows[1] = [];
    await page.locator("#code").fill(encode(guide, rows));
    await page.locator("#redeem button").click();
    assert.match(await dialog.locator(".rowtitle").nth(1).innerText(), /自由安排/);
    await act("applycode");
    assert.deepEqual(await list(), []);
    await act("undo");
    assert.deepEqual(await list(), ["visit", "afternoon"]);
    await act("day:0", "options", "clear", "confirm:clear");
    assert.match(await page.locator(".blank").innerText(), /2 项候选中有 1 项待核实/);
  }

  const trip = fixture("day", (g) => {
    g.places = sample.places;
    g.groups[0].selected = [];
    g.arrangements.find((a) => a.id === "dusk").pending = "须确认岸边步道是否开放。";
    g.groups[2].selected = [];
    g.groups[2].advice = "这天由你自己安排，也可以临时看看附近。";
    g.arrangements.find((a) => a.id === "tea").pending = "须先确认茶馆是否营业。";
    for (const a of g.arrangements) delete a.alternatives;
    g.dayCount = 20;
    while (g.groups.length < g.dayCount) {
      const id = "walk-" + g.groups.length;
      g.groups.push({ ...g.groups[2], id, pool: [id], selected: [id] });
      g.arrangements.push({ ...g.arrangements.at(-1), id });
    }
  });
  await open(trip);
  assert.match(await page.locator(".blank").innerText(), /2 项候选的参与条件均待核实/);
  await act("pool");
  assert.equal(await dialog.locator('[data-action^="pending:"]').count(), 2);
  assert.equal(await dialog.locator('[data-action^="add:"]').count(), 0);
  await act("close");
  await act("overview", "day:19");
  const selected = await button("day:19").boundingBox();
  const bar = await page.locator(".datebar").boundingBox();
  assert.ok(selected.x >= bar.x - 1 && selected.x + selected.width <= bar.x + bar.width + 1);
  assert.ok(selected.y >= bar.y - 1 && selected.y + selected.height <= bar.y + bar.height + 1);
  assert.ok(selected.y + selected.height <= page.viewportSize().height);
  await act("day:2");
  assert.match(await page.locator("#reading").innerText(), /这天由你自己安排/);
  assert.doesNotMatch(await page.locator(".blank").innerText(), /待核实/);
  assert.equal(await button("restore").count(), 0);
  await act("day:1", "detail:listen", "choices:listen", "pending:tea", "back");
  assert.deepEqual(await list(), trip.groups[1].selected);
  await act("detail:tea:listen", "pending:tea", "add:tea:listen");
  assert.deepEqual(await list(), ["visit", "listen", "tea", "afternoon"]);
  assert.match(await page.locator(".group-sub").innerText(), /待核实/);
  await act("options", "edit");
  assert.match(await page.locator("[data-row=tea]").innerText(), /待核实/);
  await act("done", "view:map");
  const pin = page.locator("#street [data-place=pingjiang]");
  assert.match(await pin.getAttribute("aria-label"), /第 3 项待核实/);
  assert.match(await pin.innerText(), /待核实/);
  await act("view:list", "share");
  const shared = await dialog.locator("a[target]").getAttribute("href");
  await act("close");
  await page.goto(shared);
  await page.reload();
  assert.deepEqual(await list(), ["visit", "listen", "tea", "afternoon"]);
  await act("detail:tea");
  assert.match(await dialog.innerText(), /须先确认茶馆是否营业/);
  await page.close();
  console.log(width, "current, original and incoming summaries, long trip, empty day and pending stop passed");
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
  for (const width of [320, 1024]) await snapshots(width);
  for (const width of [320, 390, 1024]) await journey(width);
} finally {
  await close();
  assert.deepEqual(errors, []);
}
