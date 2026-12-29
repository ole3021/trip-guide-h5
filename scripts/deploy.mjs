import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const base = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url)));
const idPattern = /^[a-f0-9]{32}$/;
const owner = (name) => "ole3021/trip-guide-h5/" + name;

export function workerName(channel, pr) {
  if ((channel === "production" || channel === "bootstrap") && !pr) return base.name;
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

export function configuration(name, id, hostname, paused, bootstrap = false) {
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
  // Only the explicit first installation touches the zone. Subsequent deployments
  // leave the existing Custom Domain in place and require no route permissions.
  if (bootstrap && production) {
    // Noninteractive Wrangler can replace an existing DNS record without a prompt.
    assert.equal(hostname, "trip.intloom.ai", "Review a hostname change before attaching a Custom Domain");
    config.route = { pattern: hostname, custom_domain: true };
  }
  if (!production) config.ratelimits[0].namespace_id = String(30000000 + Number(name.split("-").at(-1)));
  config.kv_namespaces[0].id = id;
  config.vars.PUBLISH_PAUSED = paused;
  config.vars.TRIP_GUIDE_OWNER = owner(name);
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

function cloudflare(account, token) {
  // For a local installation let Wrangler resolve its own login, including keyring storage.
  const auth = token || JSON.parse(wrangler("auth", "token", "--json")).token;
  assert.ok(auth, "Authenticate Wrangler or set CLOUDFLARE_API_TOKEN");
  return async (path, method = "GET", data) => {
    const raw = path.includes("/values/");
    const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account + path, {
      method,
      headers: {
        Authorization: "Bearer " + auth,
        "Content-Type": raw ? "text/plain" : "application/json",
      },
      body: raw ? data : JSON.stringify(data),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (response.ok && raw && method === "GET") return response.text();
    if (response.status === 204) return;
    const packet = await response.json();
    const code = packet.errors?.[0]?.code;
    if (response.status === 404 && path.endsWith("/settings") && [10007, 10090].includes(code)) return null;
    assert.ok(response.ok && packet.success, method + " " + path + " failed with HTTP " + response.status +
      (code ? " (Cloudflare " + code + ")" : ""));
    return packet.result;
  };
}

// A matching name alone cannot authorize overwriting a Worker or destroying KV.
// The separate marker also permits cleanup to resume after the Worker is gone.
export async function releaseNamespace(channel, pr, productionID, api, list) {
  const name = workerName(channel, pr);
  const settings = await api("/workers/scripts/" + name + "/settings");
  let id = channel === "production" ? productionID : namespaceID(list(), name, productionID);
  if (settings !== null) {
    const bindings = settings.bindings;
    assert.ok(bindings.some((b) => b.name === "TRIP_GUIDE_OWNER" && b.type === "plain_text" &&
      b.text === owner(name)), "Refusing to modify a Worker without its Trip Guide owner marker");
    assert.ok(id && bindings.some((b) => b.name === "TRIPS" && b.type === "kv_namespace" &&
      b.namespace_id === id), "The live TRIPS binding does not match the expected KV namespace");
  } else {
    assert.notEqual(channel, "production", "Install the production Worker with bootstrap first");
  }
  if (name === base.name) return id;

  const namespaces = "/storage/kv/namespaces";
  const marker = (key) => namespaces + "/" + key + "/values/trip-guide-preview-owner";
  if (id) {
    assert.ok(await api(marker(id)) === owner(name) + "/" + id, "Refusing to modify an unmarked preview namespace");
  } else if (channel === "preview") {
    // Use the ID returned by create. Never mark a resource found by title after a failed create.
    const created = await api(namespaces, "POST", { title: name + "-trips" });
    id = namespaceID([created], name, productionID);
    assert.match(id, idPattern);
    await api(marker(id), "PUT", owner(name) + "/" + id);
  }
  if (channel === "cleanup") {
    // Wrangler's CLI delete flag would force deletion even if another service references the Worker.
    if (settings !== null) await api("/workers/workers/" + name, "DELETE");
    if (id) await api(namespaces + "/" + id, "DELETE");
  }
  return id;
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
  if (channel === "bootstrap") assert.ok(!process.env.GITHUB_ACTIONS, "Bootstrap must run locally");
  if (process.env.GITHUB_ACTIONS && (!account || !token)) {
    if (channel === "production") throw new Error("Missing Cloudflare production credentials");
    return report("::warning::Skipped " + channel + " because Cloudflare preview credentials are missing.");
  }
  assert.match(account, idPattern, "Select an explicit CLOUDFLARE_ACCOUNT_ID");
  if (channel !== "cleanup") assert.match(sha, /^[a-f0-9]{40}$/);
  const id = await releaseNamespace(channel, pr, productionID, cloudflare(account, token),
    () => JSON.parse(wrangler("kv", "namespace", "list")));
  if (channel === "cleanup") return report("Preview resources absent or removed for " + name);
  const config = configuration(name, id, hostname, paused || "false", channel === "bootstrap");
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
    const url = name === base.name ? "https://" + hostname :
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
