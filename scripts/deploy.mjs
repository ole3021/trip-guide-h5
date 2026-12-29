import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const base = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url)));
const idPattern = /^[a-f0-9]{32}$/;

export function workerName(channel, pr) {
  if (channel === "production" && !pr) return base.name;
  assert.ok(["preview", "cleanup"].includes(channel));
  assert.match(pr, /^[1-9]\d{0,7}$/);
  return base.name + "-pr-" + pr;
}

export function namespaceID(namespaces, name, productionID) {
  const matches = namespaces.filter((item) => item.title === name + "-trips");
  assert.ok(matches.length <= 1, "Ambiguous KV namespace");
  const id = matches[0]?.id;
  if (id) assert.match(id, idPattern);
  if (name === base.name) {
    assert.match(productionID, idPattern, "Set TRIPS_KV_ID to the provisioned production namespace ID");
    assert.equal(id, productionID, "Wrong production namespace");
  } else if (id) {
    assert.notEqual(id, productionID, "Cannot use production KV for previews");
  }
  return id;
}

export function configuration(name, id, hostname, paused) {
  const production = name === base.name;
  assert.match(id, idPattern);
  assert.ok(["true", "false"].includes(paused), "PUBLISH_PAUSED must be true or false");
  if (production) {
    assert.match(hostname, /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
      "Set TRIPS_HOSTNAME to a confirmed DNS name");
    assert.ok(!hostname.endsWith(".workers.dev"));
  }
  const config = structuredClone(base);
  config.name = name;
  // The config file goes under .wrangler/<temporary directory>/.
  config.main = "../../dist/worker/worker.js";
  config.assets.directory = "../../dist/site";
  config.no_bundle = true;
  config.minify = false;
  config.upload_source_maps = false;
  config.workers_dev = !production;
  if (production) config.route = { pattern: hostname, custom_domain: true };
  else config.ratelimits[0].namespace_id = String(30000000 + Number(name.split("-").at(-1)));
  config.kv_namespaces[0].id = id;
  config.vars.PUBLISH_PAUSED = paused;
  return config;
}

function wrangler(...args) {
  return execFileSync("node_modules/.bin/wrangler", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false" },
  });
}

function report(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + "\n");
}

// The noninteractive CLI delete flag also forces deletion of a referenced Worker.
// Use the non-forcing endpoint, treating already absent Workers as a successful retry.
async function cleanup(name, account, token, id) {
  assert.match(name, /^trip-guide-h5-pr-[1-9]\d*$/);
  assert.ok(token, "Cleanup requires a scoped Cloudflare API token");
  const result = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account + "/workers/workers/" + name, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  assert.ok(result.ok || result.status === 404, "Preview cleanup failed with HTTP " + result.status);
  if (id) wrangler("kv", "namespace", "delete", "--namespace-id", id, "--skip-confirmation");
  report("Removed preview resources for " + name);
}

async function verify(url) {
  const expected = readFileSync("dist/site/sw.js");
  for (let attempt = 0; attempt < 18; attempt++) {
    try {
      const response = await fetch(url + "/sw.js", {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok && expected.equals(new Uint8Array(await response.arrayBuffer()))) return;
    } catch {
      // DNS and edge propagation may take a few seconds.
    }
    await sleep(5000);
  }
  throw new Error("Deployed service worker did not match the verified build");
}

async function deploy(channel, pr, sha) {
  const name = workerName(channel, pr);
  const {
    CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token,
    TRIPS_KV_ID: productionID, TRIPS_HOSTNAME: hostname, PUBLISH_PAUSED: paused,
  } = process.env;
  if (process.env.GITHUB_ACTIONS && (!account || !token)) {
    if (channel === "production") throw new Error("Missing Cloudflare production credentials");
    return report("::warning::Skipped " + channel + " because Cloudflare preview credentials are missing.");
  }
  assert.match(account, idPattern, "Select an explicit CLOUDFLARE_ACCOUNT_ID");
  const find = () => namespaceID(JSON.parse(wrangler("kv", "namespace", "list")), name, productionID);
  if (channel === "cleanup") return cleanup(name, account, token, find());

  assert.match(sha, /^[a-f0-9]{40}$/);
  let id = find();
  if (!id && channel === "preview") {
    wrangler("kv", "namespace", "create", name + "-trips", "--no-update-config");
    id = find();
  }
  const config = configuration(name, id, hostname, paused || "false");
  mkdirSync(".wrangler", { recursive: true });
  const directory = mkdtempSync(".wrangler/release-");
  try {
    const path = directory + "/wrangler.json";
    writeFileSync(path, JSON.stringify(config));
    process.env.WRANGLER_OUTPUT_FILE_PATH = directory + "/output.jsonl";
    console.log(wrangler("deploy", "--config", path, "--tag", sha.slice(0, 12)));
    const records = readFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH, "utf8").trim().split("\n").map(JSON.parse);
    const deployed = records.findLast((item) => item.type === "deploy");
    assert.equal(deployed.worker_name, name);
    assert.ok(deployed.version_id);
    const url = channel === "production" ? "https://" + hostname :
      "https://" + deployed.targets[0].replace(/^https:\/\//, "").replace(/\/$/, "");
    if (channel === "preview") assert.match(url, new RegExp("^https://" + name + "\\.[a-z0-9-]+\\.workers\\.dev$"));
    report([name, sha, deployed.version_id, url].join(" · "));
    await verify(url);
    report("Verified sw.js matches the CI artifact.");
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "url=" + url + "\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (import.meta.main) await deploy(...process.argv.slice(2));
