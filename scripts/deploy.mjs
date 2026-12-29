import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const base = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url)));
const idPattern = /^[a-f0-9]{32}$/;
const owner = (name) => "ole3021/trip-guide-h5/" + name;

const previewParent = base.name + "-preview";
function previewName(pr) {
  assert.match(pr, /^[1-9]\d{0,7}$/);
  return "pr-" + pr;
}

export function workerName(channel, pr) {
  if ((channel === "production" || channel === "bootstrap") && !pr) return base.name;
  if (channel === "bootstrap-preview" && !pr) return previewParent;
  assert.ok(["preview", "cleanup"].includes(channel));
  previewName(pr);
  return previewParent;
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

export function configuration(name, id, hostname, paused, bootstrap = false, pr) {
  const production = name === base.name;
  assert.ok(production || name === previewParent, "Unexpected Worker name");
  if (production) assert.ok(!pr, "Cannot deploy a Preview on production");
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
  config.preview_urls = !production;
  // Only the explicit first installation touches the zone. Subsequent deployments
  // leave the existing Custom Domain in place and require no route permissions.
  if (bootstrap && production) {
    // Noninteractive Wrangler can replace an existing DNS record without a prompt.
    assert.equal(hostname, "trip.intloom.ai", "Review a hostname change before attaching a Custom Domain");
    config.route = { pattern: hostname, custom_domain: true };
  }
  config.kv_namespaces[0].id = id;
  config.vars.PUBLISH_PAUSED = paused;
  config.vars.TRIP_GUIDE_OWNER = owner(name);
  if (!production) {
    config.vars.TRIP_GUIDE_PREVIEW = pr ? previewName(pr) : "base";
    config.ratelimits[0].namespace_id = String(30000000 + Number(pr || 0));
    // Wrangler Previews inherit the top-level static assets, but need explicit
    // variables and bindings. Use the same values for the local rehearsal.
    if (pr) config.previews = {
      vars: config.vars,
      kv_namespaces: config.kv_namespaces,
      ratelimits: config.ratelimits,
    };
  }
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
  return async (path, method = "GET") => {
    const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account + path, {
      method,
      headers: { Authorization: "Bearer " + auth },
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (response.status === 204) return;
    const packet = await response.json();
    const code = packet.errors?.[0]?.code;
    if (response.status === 404 && path.endsWith("/settings") && [10007, 10090].includes(code)) return null;
    if (response.status === 404 && path.includes("/previews/") && code === 10025) return null;
    assert.ok(response.ok && packet.success, method + " " + path + " failed with HTTP " + response.status +
      (code ? " (Cloudflare " + code + ")" : ""));
    return packet.result;
  };
}

// CI can only deploy to a provisioned Worker with its fixed binding. A Preview
// is a child of the preview Worker, never a Worker or KV namespace of its own.
export async function releaseNamespace(channel, pr, productionID, api, list, previewID) {
  const name = workerName(channel, pr);
  assert.match(productionID, idPattern, "Set TRIPS_KV_ID to the production namespace ID");
  const id = name === previewParent ? previewID : productionID;
  if (name === previewParent) {
    assert.match(previewID, idPattern, "Set TRIPS_PREVIEW_KV_ID to the preview namespace ID");
    assert.notEqual(previewID, productionID, "Cannot use production KV for previews");
  }
  if (channel === "bootstrap" || channel === "bootstrap-preview") {
    const namespaces = list();
    if (channel === "bootstrap-preview") namespaceID(namespaces, base.name, productionID);
    assert.equal(namespaceID(namespaces, name, productionID), id, "Wrong bootstrap namespace");
  }
  const settings = await api("/workers/scripts/" + name + "/settings");
  if (settings === null) {
    assert.equal(channel, "bootstrap", "Install the fixed Worker before using it");
    return id;
  }
  const bindings = settings.bindings;
  const variable = (key) => bindings.find((b) => b.name === key && b.type === "plain_text")?.text;
  const workerOwner = variable("TRIP_GUIDE_OWNER");
  // One local migration of the original sandbox after its Worker and KV were renamed.
  const migrating = channel === "bootstrap-preview" && workerOwner === owner(base.name + "-pr-4");
  assert.ok(migrating || workerOwner === owner(name), "Worker owner marker mismatch");
  assert.ok(bindings.some((b) => b.name === "TRIPS" && b.type === "kv_namespace" &&
    b.namespace_id === id), "The live TRIPS binding does not match the expected KV namespace");
  if (name === previewParent && !migrating) {
    assert.equal(variable("TRIP_GUIDE_PREVIEW"), "base", "Unexpected preview parent");
  }
  if (channel === "cleanup") {
    const path = "/workers/workers/" + previewParent + "/previews/" + previewName(pr);
    // The entire pr-<number> namespace on this fixed parent belongs to this repository.
    await api(path, "DELETE");
  }
  return id;
}

export function previewURL(record, pr) {
  const label = previewName(pr);
  assert.equal(record.worker_name, previewParent);
  assert.equal(record.preview_name, label);
  assert.ok(record.deployment_id, "Missing Preview deployment ID");
  const expected = new RegExp("^https://" + label + "-" + previewParent + "\\.[a-z0-9-]+\\.workers\\.dev/?$");
  const url = record.preview_urls?.find((value) => expected.test(value));
  assert.ok(url, "Missing stable workers.dev Preview URL");
  return new URL(url).origin;
}

async function verify(url, parent) {
  const sw = readFileSync("dist/site/sw.js");
  const html = readFileSync("dist/site/index.html");
  // The service worker can stay identical while headers or edge HTML change.
  // The parent deliberately refuses /t/* and never needs a guide fixture.
  const pages = parent ? ["/"] : ["/", "/t/" + "0".repeat(32)];
  for (let attempt = 0; attempt < 18; attempt++) {
    try {
      const checks = await Promise.all(["/sw.js", ...pages].map(async (path) => {
        const isPage = path !== "/sw.js";
        const response = await fetch(url + path, {
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          headers: isPage ? { Accept: "text/html", "User-Agent": "Mozilla/5.0 TripGuideRelease" } : {},
        });
        const body = new Uint8Array(await response.arrayBuffer());
        if (!response.ok) return false;
        if (!isPage) return sw.equals(body);
        const cache = response.headers.get("cache-control") || "";
        return html.equals(body) && cache.includes("no-transform") &&
          (path === "/" || (cache.includes("private") && cache.includes("no-store")));
      }));
      if (checks.every(Boolean)) return;
    } catch {
      // DNS and edge propagation may take a few seconds.
    }
    await sleep(5000);
  }
  throw new Error("Deployed service worker, reader HTML or cache headers did not match the verified build");
}

async function deploy(channel, pr, sha) {
  const name = workerName(channel, pr);
  const {
    CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token,
    TRIPS_KV_ID: productionID, TRIPS_PREVIEW_KV_ID: previewID, TRIPS_HOSTNAME: hostname, PUBLISH_PAUSED: paused,
  } = process.env;
  if (channel === "bootstrap" || channel === "bootstrap-preview")
    assert.ok(!process.env.GITHUB_ACTIONS, "Bootstrap must run locally");
  if (process.env.GITHUB_ACTIONS && (!account || !token)) {
    if (channel === "production") throw new Error("Missing Cloudflare production credentials");
    return report("::warning::Skipped " + channel + " because Cloudflare preview credentials are missing.");
  }
  assert.match(account, idPattern, "Select an explicit CLOUDFLARE_ACCOUNT_ID");
  if (channel !== "cleanup") assert.match(sha, /^[a-f0-9]{40}$/);
  const id = await releaseNamespace(channel, pr, productionID, cloudflare(account, token),
    () => JSON.parse(wrangler("kv", "namespace", "list")), previewID);
  if (channel === "cleanup") return report("Named Preview absent or removed for " + name + "/" + previewName(pr));
  const config = configuration(name, id, hostname, paused || "false", channel === "bootstrap", pr);
  mkdirSync(".wrangler", { recursive: true });
  const directory = mkdtempSync(".wrangler/release-");
  try {
    const path = directory + "/wrangler.json";
    writeFileSync(path, JSON.stringify(config));
    process.env.WRANGLER_OUTPUT_FILE_PATH = directory + "/output.jsonl";
    const preview = channel === "preview";
    const args = preview
      ? ["preview", "--name", previewName(pr), "--worker-name", previewParent, "--ignore-base-config"]
      : ["deploy"];
    console.log(wrangler(...args, "--config", path, "--tag", sha.slice(0, 12)));
    const records = readFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH, "utf8").trim().split("\n").map(JSON.parse);
    const deployed = records.findLast((item) => item.type === args[0]);
    assert.equal(deployed.worker_name, name);
    const version = preview ? deployed.deployment_id : deployed.version_id;
    assert.ok(version);
    let url;
    if (preview) url = previewURL(deployed, pr);
    else if (name === base.name) url = "https://" + hostname;
    else {
      url = "https://" + deployed.targets[0].replace(/^https:\/\//, "").replace(/\/$/, "");
      assert.match(url, new RegExp("^https://" + name + "\\.[a-z0-9-]+\\.workers\\.dev$"));
    }
    report([name, sha, version, url].join(" · "));
    await verify(url, channel === "bootstrap-preview");
    report("Verified sw.js, reader HTML and cache headers.");
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "url=" + url + "\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (import.meta.main) await deploy(...process.argv.slice(2));
