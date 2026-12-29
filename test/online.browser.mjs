import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import { chromium, webkit } from "playwright-core";
import { fixture } from "./fixture.mjs";
import { launchWorker } from "./worker-harness.mjs";

const site = "dist/site/";
const reader = (await readdir(site)).find((name) => name.startsWith("reader-"));
const bytes = (
  await Promise.all(["index.html", reader].map(async (name) => gzipSync(await readFile(site + name)).length))
).reduce((sum, size) => sum + size);
assert.ok(bytes < 110 * 1024, "Keep the initial compressed reader below 110 KiB");
const browser =
  process.env.BROWSER === "webkit"
    ? await webkit.launch()
    : await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
const { origin, close } = await launchWorker();
try {
  for (const [path, policy] of [
    ["/", "public, max-age=0, must-revalidate, no-transform"],
    ["/sw.js", "no-cache"],
    ["/" + reader, "public, max-age=31536000, immutable"],
  ]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), policy);
    await response.body.cancel();
  }
  const guide = fixture("day");
  const key = randomBytes(32).toString("hex");
  const api = origin + "/api/trips";
  async function create() {
    return fetch(api, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ guide }),
    });
  }
  const created = await create();
  assert.equal(created.status, 201);
  const { url, id, managementToken, expiresAt } = await created.json();
  assert.equal(url, origin + "/t/" + id);
  assert.equal((await (await create()).json()).id, id);
  const authorized = { Authorization: "Bearer " + managementToken, "Content-Type": "application/json" };
  const endpoint = api + "/" + id;
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (!request.url().startsWith(origin + "/") || request.url().includes("suzhou.json"))
      errors.push(request.url());
  });
  const opened = await page.goto(url);
  assert.equal(opened.headers()["cache-control"], "private, no-store, no-transform");
  assert.match(opened.headers()["x-robots-tag"], /noindex/);
  assert.match(opened.headers()["content-security-policy"], /script-src 'self'/);
  assert.ok(!(await opened.text()).includes(guide.title));
  const title = page.locator(".journal h1");
  assert.equal(await title.innerText(), guide.title);
  assert.equal(await page.locator(".validity time").getAttribute("datetime"), expiresAt);
  await page.locator('[data-action="day:2"]').click();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(
    async (url) => navigator.serviceWorker.controller?.state === "activated" && !!(await caches.match(url)),
    endpoint,
  );
  const stored = await page.evaluate(async (url) => (await caches.match(url)).text(), endpoint);
  assert.ok(!stored.includes(managementToken) && !stored.includes(key));
  // Reopen in a fresh tab while completely offline, including navigation and JS.
  await context.setOffline(true);
  const offline = await context.newPage();
  offline.setDefaultTimeout(7000);
  await offline.goto(url);
  assert.equal(await offline.locator(".journal h1").innerText(), guide.title);
  await offline.locator(".cached").waitFor();
  assert.equal(await offline.locator('.datebtn[aria-pressed="true"]').getAttribute("data-action"), "day:2");
  await offline.goto(origin + "/t/" + "0".repeat(32));
  await offline.locator(".link-status p").filter({ hasText: "没有可用的离线副本" }).waitFor();
  const expiredId = "1".repeat(32);
  await offline.evaluate(async ({ endpoint, expiredId }) => {
    const cache = await caches.open("trip-public-v3");
    const saved = await (await cache.match(endpoint)).json();
    await cache.put("/api/trips/" + expiredId, Response.json({
      ...saved, id: expiredId, expiresAt: new Date(Date.now() - 1000).toISOString(),
    }));
    localStorage.setItem("trip-guide:day:" + expiredId, "old");
  }, { endpoint, expiredId });
  await offline.goto(origin + "/t/" + expiredId);
  await offline.locator(".link-status h1").filter({ hasText: "已过期" }).waitFor();
  assert.equal(await offline.locator(".journal").count(), 0);
  assert.equal(await offline.evaluate(async (id) => !!(await caches.match("/api/trips/" + id)), expiredId), false);
  assert.equal(await offline.evaluate((id) => localStorage.getItem("trip-guide:day:" + id), expiredId), null);
  await offline.close();
  await context.setOffline(false);
  // Simulate a different edge that has not observed a newly published ID yet.
  // Its real 404 must not evict the still-current copy from the first edge.
  const missing = "0".repeat(32);
  await page.evaluate(
    async ({ endpoint, missing }) => {
      const cache = await caches.open("trip-public-v3");
      const saved = await (await cache.match(endpoint)).json();
      await cache.put(
        "/api/trips/" + missing,
        Response.json({ ...saved, id: missing, url: location.origin + "/t/" + missing }),
      );
    },
    { endpoint, missing },
  );
  const other = await context.newPage();
  await other.goto(origin + "/t/" + missing);
  await other.locator(".cached").waitFor({ timeout: 5000 });
  assert.equal(await other.locator(".journal h1").innerText(), guide.title);
  await other.close();
  const next = fixture("day", (g) => {
    g.title = "重访水乡";
  });
  await wait(1100);
  const response = await fetch(endpoint, {
    method: "PUT",
    headers: authorized,
    body: JSON.stringify({ guide: next }),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).expiresAt, expiresAt);
  await page.reload();
  assert.equal(await title.innerText(), next.title);
  await page.waitForFunction(
    async (url) => (await (await caches.match(url)).json()).guide.title === "重访水乡",
    endpoint,
  );
  await wait(1100);
  assert.equal((await fetch(endpoint, { method: "DELETE", headers: authorized })).status, 204);
  await page.reload();
  await page.locator(".link-status p").filter({ hasText: "过期或被删除" }).waitFor();
  assert.equal(await page.evaluate(async (url) => !!(await caches.match(url)), endpoint), false);
  assert.equal(await page.evaluate((id) => localStorage.getItem("trip-guide:day:" + id), id), null);
  assert.deepEqual(errors, []);
  console.log(
    "Local Worker, mobile read, offline reopen, isolated cache, update and deletion passed.",
    bytes,
    "gzip bytes",
  );
} finally {
  await browser.close();
  await close();
}
