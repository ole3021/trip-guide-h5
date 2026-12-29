// Exercise the actual release artifact and generated bindings without any Cloudflare account.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { unstable_dev as start } from "wrangler";
import { configuration, workerName } from "../scripts/deploy.mjs";
import { fixture } from "./fixture.mjs";

await mkdir(".wrangler", { recursive: true });
const directory = await mkdtemp(".wrangler/rehearsal-");
async function run(config, verify) {
  const path = directory + "/wrangler.json";
  await writeFile(path, JSON.stringify(config));
  const worker = await start("dist/worker/worker.js", {
    config: path, ip: "127.0.0.1", port: 0, local: true, logLevel: "error",
    persistTo: resolve(directory, "kv"),
    experimental: {
      disableDevRegistry: true, disableExperimentalWarning: true,
      watch: false, showInteractiveDevSession: false,
    },
  });
  try {
    await verify("http://127.0.0.1:" + worker.port + "/api/trips");
  } finally {
    await worker.stop();
  }
}

const production = configuration(workerName("production"), "a".repeat(32), "trips.example.com", "false");
const paused = structuredClone(production);
paused.vars.PUBLISH_PAUSED = "true";
const preview = configuration(workerName("preview", "24"), "b".repeat(32), "", "false");
const guide = fixture("day");
const publish = {
  method: "POST",
  headers: { "Content-Type": "application/json", "Idempotency-Key": randomBytes(32).toString("hex") },
  body: JSON.stringify({ guide }),
};

try {
  let first;
  await run(production, async (api) => {
    const response = await fetch(api, publish);
    assert.equal(response.status, 201);
    first = await response.json();
  });
  await run(paused, async (api) => {
    const response = await fetch(api, publish);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, "PUBLISH_PAUSED");
    const saved = await fetch(api + "/" + first.id);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).guide.version, guide.version);
  });
  await run(preview, async (api) => {
    assert.equal((await fetch(api + "/" + first.id)).status, 404);
  });
  await run(production, async (api) => {
    const response = await fetch(api, publish);
    assert.equal(response.status, 200);
    const replay = await response.json();
    assert.equal(replay.id, first.id);
    assert.equal(replay.expiresAt, first.expiresAt);
    const path = new URL(replay.url).pathname;
    assert.equal(path, "/t/" + first.id);
    assert.equal((await fetch(new URL(path, api), { redirect: "error" })).status, 200);
  });
  console.log("Local release bundle passed pause, KV isolation and configuration rollback.");
} finally {
  await rm(directory, { recursive: true, force: true });
}
