import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import worker from "../src/worker.js";
import { destinationZone, expiration } from "../src/expiry.js";
import { fixture } from "./fixture.mjs";

const day = 86_400_000;
const original = fixture("day");
const dated = JSON.parse(await readFile("fixtures/suzhou.json", "utf8"));
const random = () => randomBytes(32).toString("hex");
const origin = "https://guides.example";

function setup() {
  const records = new Map();
  const counters = { reads: 0, writes: 0, keys: [] };
  const env = {
    PUBLISH_PAUSED: "false",
    PUBLISH_LIMITER: {
      async limit({ key }) {
        counters.keys.push(key);
        return { success: key !== "192.0.2.9" };
      },
    },
    TRIPS: {
      async get(id, type) {
        counters.reads++;
        assert.equal(type, "json");
        return JSON.parse(records.get(id)?.value ?? "null");
      },
      async put(id, value, options) {
        counters.writes++;
        records.set(id, { value, expiration: options.expiration });
      },
    },
  };
  async function call(method, { id, guide = original, timeZone, token, key, body, headers } = {}) {
    const url = origin + "/api/trips" + (id ? "/" + id : "");
    return worker.fetch(
      new Request(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "192.0.2.1",
          ...(key && { "Idempotency-Key": key }),
          ...(token && { Authorization: "Bearer " + token }),
          ...headers,
        },
        ...(["POST", "PUT"].includes(method) && { body: body ?? JSON.stringify({ guide, timeZone }) }),
      }),
      env,
    );
  }
  return { records, counters, call, env };
}

test("retention follows destination days including DST, no dates and a hard 90-day cap", () => {
  const now = Date.parse("2026-03-01T09:08:07.123Z");
  assert.equal(expiration(now), now + 30 * day);
  assert.equal(expiration(now, "2027-01-15", "UTC"), now + 90 * day);
  assert.equal(expiration(now, "2026-03-03", "Asia/Shanghai"), Date.parse("2026-03-10T16:00Z"));
  assert.equal(expiration(now, "2026-03-03", "America/New_York"), Date.parse("2026-03-11T04:00Z"));
  assert.equal(expiration(now, "2026-03-03", "Asia/Kathmandu"), Date.parse("2026-03-10T18:15Z"));
  assert.equal(destinationZone(original), "UTC");
  assert.equal(destinationZone(dated), "Asia/Shanghai");
  assert.equal(destinationZone(original, "Mars/Olympus"), null);
  assert.equal(destinationZone(original, "+01:00"), null);
});

test("create, lost receipt replay, same-URL edit, private deletion and stale-create protection", async () => {
  const { call, records, counters, env } = setup();
  const key = random();
  const response = await call("POST", { key });
  assert.equal(response.status, 201);
  const receipt = await response.json();
  const { id, managementToken: token, ...meta } = receipt;
  assert.match(id, /^[a-f0-9]{32}$/);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(meta.url, origin + "/t/" + id);
  assert.equal(meta.schemaVersion, 3);
  assert.equal(Date.parse(meta.expiresAt) - Date.parse(meta.createdAt), 30 * day);
  assert.equal(records.get(id).expiration, Math.ceil(Date.parse(meta.expiresAt) / 1000));
  for (const secret of [key, token]) assert.ok(!records.get(id).value.includes(secret));

  const replay = await call("POST", { key });
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), receipt);
  const revised = fixture("day", (g) => {
    g.title = "临时调整的安排";
  });
  assert.equal((await call("POST", { key, guide: revised })).status, 409);
  assert.equal((await call("POST", { key, timeZone: "Europe/London" })).status, 409);
  assert.equal((await call("GET")).status, 405);
  assert.equal((await call("GET", { id: "missing" })).status, 404);
  assert.equal((await call("GET", { id: "f".repeat(32) })).status, 404);
  const view = await call("GET", { id });
  assert.deepEqual(await view.json(), { ...meta, id, guide: original });
  assert.match(view.headers.get("X-Robots-Tag"), /noindex/);
  assert.match(view.headers.get("Cache-Control"), /no-store/);
  assert.equal(view.headers.get("Referrer-Policy"), "no-referrer");
  for (const action of ["PUT", "DELETE"]) {
    assert.equal((await call(action, { id })).status, 401);
    assert.equal((await call(action, { id, token: random() })).status, 403);
  }
  assert.equal(counters.writes, 1);
  env.PUBLISH_PAUSED = "true";
  const update = await call("PUT", { id, token, guide: revised });
  assert.equal(update.status, 200);
  const updated = await update.json();
  assert.deepEqual(updated, { ...meta, id, updatedAt: updated.updatedAt });
  assert.deepEqual((await (await call("GET", { id })).json()).guide, revised);
  assert.equal((await call("PUT", { id, token, guide: revised })).status, 200);
  assert.equal(counters.writes, 2);
  env.PUBLISH_PAUSED = "false";
  assert.equal((await call("POST", { key })).status, 200);
  assert.equal((await call("GET", { id }).then((r) => r.json())).guide.title, revised.title);
  assert.equal((await call("DELETE", { id, token })).status, 204);
  assert.deepEqual(JSON.parse(records.get(id).value), {
    deleted: true,
    tokenHash: createHash("sha256").update(token).digest("hex"),
  });
  assert.equal((await call("DELETE", { id, token })).status, 204);
  assert.equal((await call("DELETE", { id, token: random() })).status, 410);
  assert.equal(counters.writes, 3);
  assert.equal((await call("GET", { id })).status, 410);
  assert.equal((await call("POST", { key })).status, 410);
  const next = await (await call("POST", { key: random() })).json();
  assert.notEqual(next.id, id);
  assert.notEqual(next.managementToken, token);
});

test("expired records cannot be read, edited or republished under the same id", async () => {
  const { records, call } = setup();
  const key = random();
  const { id, managementToken: token } = await (await call("POST", { key })).json();
  const stored = JSON.parse(records.get(id).value);
  stored.meta.expiresAt = "2000-01-01T00:00:00.000Z";
  records.get(id).value = JSON.stringify(stored);
  assert.equal((await call("GET", { id })).status, 410);
  assert.equal((await call("PUT", { id, token })).status, 410);
  assert.equal((await call("POST", { key })).status, 410);
  assert.equal((await call("POST", { key: random(), guide: dated })).status, 422);
});

test("reject bad requests, private fields and oversized bodies before reading KV", async () => {
  const { counters, call, env } = setup();
  const post = (args) => call("POST", { key: random(), ...args });
  env.PUBLISH_PAUSED = "true";
  assert.equal((await post()).status, 503);
  assert.equal(counters.keys.length, 0);
  env.PUBLISH_PAUSED = "false";
  const limited = await post({ headers: { "CF-Connecting-IP": "192.0.2.9" } });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.deepEqual(counters.keys, ["192.0.2.9"]);
  assert.equal((await call("POST")).status, 400);
  assert.equal((await post({ body: "{" })).status, 400);
  assert.equal((await post({ body: new Uint8Array([255]) })).status, 400);
  assert.equal((await post({ body: "文".repeat(175000) })).status, 413);
  assert.equal((await post({ headers: { "Content-Length": "524289" } })).status, 413);
  assert.equal((await post({ headers: { "Content-Type": "text/html" } })).status, 415);
  assert.equal((await post({ timeZone: "Mars/Olympus" })).status, 422);
  assert.equal((await post({ body: JSON.stringify({ guide: original, secret: 1 }) })).status, 422);
  assert.equal((await post({ guide: { ...original, title: "stale" } })).status, 422);
  for (const change of [
    (g) => g.schemaVersion++,
    (g) => (g.title = "联系人：示例"),
    (g) => (g.intro = "guest name: sample"),
    (g) => (g.title = "订单编号 1234"),
    (g) => (g.title = "１３８１２３４５６７８"),
    (g) => (g.title = "a".repeat(100000)),
    (g) => g.groups[0].selected.push("missing"),
    (g) => (g.groups[0].date = "2026-02-30"),
    (g) => (g.places[0].secret = "private"),
    (g) => g.activities[0].notes.push({ label: "a", body: "b", quote: "c" }),
  ]) {
    const { version, ...data } = structuredClone(original);
    change(data);
    const guide = { ...data, version: createHash("sha256").update(JSON.stringify(data)).digest("hex") };
    assert.equal((await post({ guide })).status, 422);
  }
  assert.equal(counters.reads, 0);
  assert.equal(counters.writes, 0);
  env.TRIPS.get = () => {
    throw new Error("private value");
  };
  const failure = await post();
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), { error: "SERVICE_UNAVAILABLE" });
});

test("a fixed preview Worker isolates PR keys and disables its parent", async () => {
  const { call, env, records } = setup();
  env.TRIP_GUIDE_OWNER = "ole3021/trip-guide-h5/trip-guide-h5-preview";
  const key = random();
  for (const value of [undefined, "base", "", "0", "pr-0", "pr-4:", "pr-4/5"]) {
    env.TRIP_GUIDE_PREVIEW = value;
    assert.equal((await call("POST", { key })).status, 404);
    assert.equal((await call("GET", { id: "a".repeat(32) })).status, 404);
  }
  assert.equal(records.size, 0);
  env.TRIP_GUIDE_PREVIEW = "pr-4";
  const { id, managementToken: token } = await (await call("POST", { key })).json();
  assert.ok(records.has("pr-4:" + id));
  env.TRIP_GUIDE_PREVIEW = "pr-5";
  const headers = { "X-Trip-Guide-Preview": "pr-4" };
  for (const method of ["GET", "PUT", "DELETE"]) {
    assert.equal((await call(method, { id, token, headers })).status, 404);
  }
  assert.equal((await call("POST", { key })).status, 201);
  assert.ok(records.has("pr-5:" + id));
  assert.equal((await call("DELETE", { id, token })).status, 204);
  env.TRIP_GUIDE_PREVIEW = "pr-4";
  assert.equal((await call("GET", { id })).status, 200);
  assert.equal((await call("POST", { key })).status, 200);
  assert.equal(records.size, 2);
});
