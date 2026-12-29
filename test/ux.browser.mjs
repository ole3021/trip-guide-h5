import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright-core";
import { mapLink, publicPhone, qrCode } from "../src/reader-tools.js";
import { parse } from "../src/share.js";

const { version, ...data } = JSON.parse(await readFile("fixtures/suzhou.json", "utf8"));
// Synthetic contact and dining note for DOM checks. Never place a call.
const fact = { kind: "standing", sourceId: "museum", claim: "咨询电话 0512-12345678" };
const garden = data.activities.find((a) => a.id === "garden");
garden.facts.push(fact);
garden.notes.push({ label: "附近", body: "门口的餐厅" });
const guide = { ...data, version: createHash("sha256").update(JSON.stringify(data)).digest("hex") };
assert.notEqual(guide.version, version);
assert.equal(publicPhone({ ...fact, kind: "historical" }), undefined);
assert.equal(publicPhone({ ...fact, claim: "咨询电话 13800001111" }), undefined);
assert.equal(publicPhone({ ...fact, claim: "咨询电话 0512-12345678#8" }), undefined);
assert.equal(publicPhone({ ...fact, sourceId: undefined }), undefined);
assert.equal(qrCode("a".repeat(2049)), "");
const point = guide.places.find((p) => p.id === "subo").point;
const international = new URL(mapLink({ ...point, preferredSystem: "WGS84" }).url);
assert.equal(international.origin, "https://www.google.com");
assert.equal(international.searchParams.get("query"), "31.32514,120.62354");
assert.equal(international.searchParams.get("api"), "1");

const browser =
  process.env.BROWSER === "webkit"
    ? await webkit.launch()
    : await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
const origin = "https://guide.example";
const first = origin + "/t/" + "a".repeat(32);
const second = origin + "/t/" + "b".repeat(32);
const errors = [];
async function journey(width) {
  const page = await browser.newPage({
    viewport: { width, height: 710 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
    isMobile: width < 840,
    hasTouch: width < 840,
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s) => (window.copied = s) } });
    Object.defineProperty(navigator, "share", {
      value: async ({ url }) => (window.shared = url),
      writable: true,
    });
  });
  // Exercise the built online entry point with an isolated API fixture, without
  // sending the guide, search terms or QR contents over the network.
  await page.route("**/*", async (route) => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin) {
      errors.push(host);
      return route.abort();
    }
    if (pathname.startsWith("/api/trips/")) {
      const id = pathname.split("/").at(-1);
      return route.fulfill({
        json: {
          id,
          url: origin + "/t/" + id,
          guide,
          schemaVersion: 3,
          timeZone: "Asia/Shanghai",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        },
      });
    }
    return route.fulfill({ path: "dist/site" + (pathname.startsWith("/t/") ? "/index.html" : pathname) });
  });
  const act = async (...actions) => {
    for (const key of actions)
      await page
        .locator('[data-action="' + key + '"]:visible')
        .last()
        .click();
  };
  const visibleDay = () => page.locator('.datebtn[aria-pressed="true"]').getAttribute("data-action");
  const copied = () => page.evaluate(() => window.copied);
  const fit = async () => {
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll("dialog[open] .modbody")].every(
            (el) => el.scrollWidth <= el.clientWidth,
          ),
      ),
    );
  };

  await page.goto(first + "?tracking=ignored");
  assert.equal(await visibleDay(), "day:1");
  assert.match(await page.locator(".validity").innerText(), /有效至.*\d{2}:\d{2}/);
  assert.equal(await page.locator('[data-action="file"]').count(), 0);
  await act("overview", "find:stay");
  const hits = page.locator("#matches");
  assert.match(await hits.innerText(), /两晚住在哪里/);
  await act("find:food");
  assert.match(await hits.innerText(), /苏博本馆/);
  await act("find:all");
  assert.equal(await hits.locator("button").count(), guide.groups.length);
  const query = page.locator("#query");
  await query.fill("找不到的地方");
  assert.match(await hits.innerText(), /没有找到/);
  await query.fill("东北街 204 号");
  await fit();
  await act("jump:1:visit");
  await fit();
  const amap = new URL(await page.locator(".place-actions a").getAttribute("href"));
  assert.equal(amap.origin, "https://uri.amap.com");
  assert.equal(amap.searchParams.get("coordinate"), "gaode");
  assert.equal(amap.searchParams.get("position"), "120.6277224,31.3229758");
  assert.equal(await page.locator(".phone").getAttribute("href"), "tel:051212345678");
  await act("copyaddress:subo");
  assert.equal(await copied(), "东北街 204 号，认准本馆大门");
  await act("copyname:subo");
  assert.equal(await copied(), "苏州博物馆本馆");
  await act("back");
  assert.equal(await query.inputValue(), "东北街 204 号");
  await query.fill("山塘河");
  await act("jump:0:dusk");
  assert.equal(await page.locator(".place-actions a").count(), 0);
  await act("close");
  assert.equal(await visibleDay(), "day:0");
  await page.reload();
  assert.equal(await visibleDay(), "day:0");
  await page.goto(second);
  assert.equal(await visibleDay(), "day:1");
  await act("overview");
  await query.fill("2026-06-07");
  await act("day:2", "top");
  assert.equal(await page.evaluate(() => scrollY), 0);

  await act("share", "native");
  assert.equal(await page.evaluate(() => window.shared), second);
  assert.equal(await page.locator('[data-action="download"]').count(), 0);
  assert.equal(await page.locator(".qr svg path").count(), 1);
  await fit();
  await act("copyurl");
  assert.equal(await copied(), second);
  await page.evaluate(() => {
    window.copied = null;
    navigator.share = async () => {
      throw new DOMException("Cancelled", "AbortError");
    };
  });
  await act("native");
  assert.equal(await copied(), null);
  await page.evaluate(() => {
    navigator.share = undefined;
  });
  await act("close", "day:1", "detail:listen", "remove:listen", "share", "native");
  const snapshot = await copied();
  assert.ok(snapshot.startsWith(second + "#v="));
  assert.deepEqual(parse(guide, snapshot)[1], ["visit", "afternoon"]);
  assert.match(await page.locator("#copyfeedback").innerText(), /已复制链接/);
  await page.goto(snapshot);
  assert.equal(await visibleDay(), "day:1");
  assert.equal(await page.locator('[data-row="listen"]').count(), 0);
  await page.goto(snapshot.replace(guide.version, version));
  await page.locator('dialog[data-kind="error"]').waitFor();
  await act("close");
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("Disabled");
      },
    });
    document.execCommand = () => false;
  });
  await page.goto(second + "?tracking=ignored");
  await act("day:2", "share");
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error("Disabled");
    };
  });
  await act("copyurl");
  assert.equal(await page.locator("#fallback").inputValue(), second);
  await page.close();
}

try {
  for (const width of [320, 1024]) await journey(width);
  assert.deepEqual(errors, []);
  console.log("Online reading, lookup, navigation, contact, sharing and resume passed.");
} finally {
  await browser.close();
}
