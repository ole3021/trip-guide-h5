import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import guide from "../fixtures/suzhou.json" with { type: "json" };
import tile from "../src/maps/suzhou.json" with { type: "json" };

const bundled = execFileSync("bun", ["build", "src/map.js", "--target=browser", "--minify"], {
  encoding: "utf-8",
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
try {
  const page = await browser.newPage({
    viewport: { width: 320, height: 680 },
    offline: true,
    hasTouch: true,
    acceptDownloads: true,
  });
  page.setDefaultTimeout(3000);
  const errors = [],
    network = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) network.push(request.url());
  });
  await page.setContent('<div id="host"></div><canvas id="mini" width="622" height="520"></canvas>');
  await page.evaluate(async (source) => {
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    window.api = await import(url);
    URL.revokeObjectURL(url);
  }, bundled);

  const show = (data = guide, groupIndex = 1, focusId, selection) =>
    page.evaluate(
      ({ data, groupIndex, focusId, selection }) => {
        window.dispose?.();
        const rows = data.groups.map((g) => g.selected);
        if (selection) rows[groupIndex] = selection;
        window.dispose = api.mount(document.getElementById("host"), {
          guide: data,
          groupIndex,
          rows,
          focusId,
          onPlace: (id) => {
            window.lastPlace = id;
          },
        });
        return api.thumbnail(document.getElementById("mini"), data, groupIndex, rows[groupIndex]);
      },
      { data, groupIndex, focusId, selection },
    );

  const pins = page.locator(".pin:visible"),
    credit = page.locator(".credit");
  const labels = () => pins.evaluateAll((buttons) => buttons.map((b) => b.dataset.place).sort());
  const pin = (id) => page.locator('[data-place="' + id + '"]');
  const tools = page.locator(".tools button");
  const scale = () => page.locator(".scale").textContent();
  // Online readers show the markers even before the optional street extract arrives.
  assert.equal((await show()).osm, false);
  await page.evaluate(tile => window.api.setBasemap(tile), tile);
  const info = await show(guide, 1, "pingtan");
  assert.deepEqual(info, { count: 3, osm: true, system: "WGS84", mixed: false });
  assert.deepEqual(await labels(), ["pingjiang", "pingtan", "subo"]);
  assert.equal(await pin("pingtan").getAttribute("aria-pressed"), "true");
  for (const width of [244, 320, 390, 768]) {
    await page.locator("#host").evaluate((el, width) => {
      el.style.width = width + "px";
      el.style.setProperty("--trip-map-height", width >= 390 ? "184px" : "280px");
    }, width);
    await page.waitForFunction(
      (width) => document.querySelector("#host > div").shadowRoot.querySelector("canvas").width === width,
      width,
    );
    assert.deepEqual(await labels(), ["pingjiang", "pingtan", "subo"]);
    assert.equal(
      await page.locator(".panel").evaluate((el) => {
        const boxes = Array.from(el.querySelectorAll(".pin,.flag,.tools,.credit,.scale"), (b) =>
          b.getBoundingClientRect(),
        );
        return boxes.some((a, i) =>
          boxes
            .slice(i + 1)
            .some((b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top),
        );
      }),
      false,
    );
  }
  await page.locator("#host").evaluate((el) => el.removeAttribute("style"));
  await show(guide, 1, "pingtan");
  await pin("subo").tap();
  assert.equal(await page.evaluate(() => window.lastPlace), "subo");
  const start = await scale();
  await tools.first().tap();
  await tools.first().tap();
  assert.notEqual(await scale(), start);
  await page.locator("#host canvas").press("Home");
  assert.equal(await scale(), start);
  await credit.click();
  assert.match(await page.locator(".sources").innerText(), /OpenStreetMap contributors/);
  assert.equal(await page.locator(".sources a").first().getAttribute("href"), tile.source);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(".sources [download]").click(),
  ]);
  assert.deepEqual(JSON.parse(await readFile(await download.path(), "utf8")), tile);
  await page.keyboard.press("Escape");
  assert.equal(await credit.getAttribute("aria-expanded"), "false");

  await show(guide, 1, undefined, ["tea", "visit", "afternoon"]);
  assert.deepEqual(await labels(), ["pingjiang", "pingtan", "subo"]);
  assert.equal(await pin("pingtan").getAttribute("data-kind"), "option");
  assert.match(await pin("pingjiang").getAttribute("aria-label"), /第 1、3 项/);
  assert.equal((await show(guide, 0)).count, 0);
  assert.equal(await pins.count(), 0);
  assert.match(await page.locator(".empty").innerText(), /可靠点位/);

  const away = structuredClone(guide);
  for (const place of away.places) {
    if (!place.point) continue;
    const w = place.point.coordinates.WGS84;
    w.lon = place.id === "subo" ? 179.999 : -179.999;
    place.point.coordinates = { WGS84: w };
    place.point.preferredSystem = "WGS84";
  }
  away.places[1].point.landmark = "A <img src=/image onerror=alert(1)>";
  assert.deepEqual(await show(away), { count: 3, osm: false, system: "WGS84", mixed: false });
  assert.equal(await page.locator("#host img").count(), 0);
  assert.match(await page.locator(".flag").innerText(), /位置示意/);
  assert.doesNotMatch(await credit.innerText(), /OpenStreetMap/);
  assert.equal(await page.locator(".scale").isVisible(), true);
  assert.deepEqual(await labels(), ["pingjiang", "pingtan", "subo"]);

  const mixed = structuredClone(guide);
  const gcj = mixed.places[1].point.coordinates;
  delete gcj.WGS84;
  delete gcj.GCJ02.derived;
  assert.deepEqual(await show(mixed), { count: 3, osm: false, system: "GCJ02", mixed: false });
  assert.equal(await page.locator(".swap").isVisible(), false);
  delete mixed.places[2].point.coordinates.GCJ02;
  mixed.places[2].point.preferredSystem = "WGS84";
  assert.deepEqual(await show(mixed, 1, "subo"), { count: 2, osm: true, system: "WGS84", mixed: true });
  assert.deepEqual(await labels(), ["pingjiang", "subo"]);
  await page.locator(".swap").click();
  assert.deepEqual(await labels(), ["pingjiang", "pingtan"]);
  const crowded = structuredClone(guide);
  const group = crowded.groups[1];
  for (let i = 0; i < 8; i++) {
    const id = "next-" + i;
    crowded.places.push({ ...crowded.places[1], id, name: "Nearby " + i });
    crowded.activities.push({ id, placeId: id });
    crowded.arrangements.push({ id, activityId: id });
    group.pool.push(id);
  }
  await show(crowded);
  assert.equal(await pins.count(), 11);
  const extra = page.locator(".overflow .pin").last();
  await extra.click();
  assert.equal(await page.evaluate(() => window.lastPlace), await extra.getAttribute("data-place"));
  delete mixed.places[1].point;
  await show(mixed);
  assert.match(await page.locator(".flag").innerText(), /1 项无坐标/);
  assert.deepEqual(await labels(), ["pingjiang", "pingtan"]);
  await page.evaluate(() => window.dispose());
  assert.equal(await page.locator("#host > *").count(), 0);
  assert.deepEqual(network, []);
  assert.deepEqual(errors, []);
  console.log("Offline maps passed in Chromium", browser.version());
} finally {
  await browser.close();
}
