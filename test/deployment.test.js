import assert from "node:assert/strict";
import test from "node:test";
import { target } from "../scripts/deploy-target.mjs";
import { configuration, namespaceID, releaseNamespace, workerName } from "../scripts/deploy.mjs";

const repo = "owner/trip-guide-h5";
const sha = "a".repeat(40);
const other = "b".repeat(40);
const run = {
  conclusion: "success",
  event: "pull_request",
  path: ".github/workflows/check.yml",
  head_sha: sha,
  head_repository: { full_name: repo },
  pull_requests: [{ number: 24 }],
};
const pull = { state: "open", base: { ref: "main" }, head: { repo: { full_name: repo }, sha } };

test("deployment requires a successful check on the current same-repo PR", () => {
  const select = (changes = {}, live = pull) =>
    target({ workflow_run: { ...run, ...changes } }, repo, (path) => {
      assert.equal(path, "pulls/24");
      return live;
    });
  assert.deepEqual(select(), { channel: "preview", pr: 24, sha });
  for (const change of [
    { conclusion: "failure" }, { conclusion: "cancelled" }, { event: "workflow_dispatch" },
    { path: ".github/workflows/other.yml" }, { head_repository: { full_name: "fork/repo" } },
    { pull_requests: [] }, { head_sha: other },
  ]) assert.equal(select(change), undefined);
  assert.equal(select({}, { ...pull, state: "closed" }), undefined);
  assert.equal(select({}, { ...pull, head: { ...pull.head, repo: { full_name: "fork/repo" } } }), undefined);
  assert.equal(select({}, { ...pull, base: { ref: "other" } }), undefined);
});

test("only the checked main head deploys to production", () => {
  const push = { ...run, event: "push", head_branch: "main", pull_requests: [] };
  const api = (path) => {
    assert.equal(path, "git/ref/heads/main");
    return { object: { sha } };
  };
  assert.deepEqual(target({ workflow_run: push }, repo, api), { channel: "production", sha });
  assert.equal(target({ workflow_run: { ...push, head_sha: other } }, repo, api), undefined);
  assert.equal(target({ workflow_run: { ...push, head_branch: "release" } }, repo, api), undefined);
});

test("close events can only clean the numbered preview while the PR is still closed", () => {
  const event = { action: "closed", pull_request: { number: 24 } };
  assert.deepEqual(target(event, repo, () => ({ ...pull, state: "closed" })), { channel: "cleanup", pr: 24 });
  assert.equal(target(event, repo, () => pull), undefined);
  assert.equal(workerName("cleanup", "24"), workerName("preview", "24"));
  for (const pr of ["", "../", "0", "-1", "prod", "24\n", "24-pr"]) {
    assert.throws(() => workerName("cleanup", pr));
    assert.throws(() => workerName("preview", pr));
  }
});

test("production requires a pinned namespace and hostname, previews cannot bind them", () => {
  const prod = workerName("production", "");
  const preview = workerName("preview", "24");
  const namespace = "a".repeat(32);
  const testID = "b".repeat(32);
  const list = [{ id: namespace, title: prod + "-trips" }, { id: testID, title: preview + "-trips" }];
  assert.equal(namespaceID(list, preview, namespace), testID);
  assert.equal(namespaceID(list, prod, namespace), namespace);
  assert.equal(namespaceID(list, workerName("preview", "25"), namespace), undefined);
  assert.throws(() => namespaceID(list, prod, testID));
  assert.throws(() => namespaceID(list, prod, ""));
  assert.throws(() => namespaceID(list, preview, testID));

  const host = "trip.intloom.ai";
  const live = configuration(prod, namespace, host, "true");
  const trial = configuration(preview, testID, host, "false");
  assert.equal(live.route, undefined);
  assert.equal(live.routes, undefined);
  assert.deepEqual(configuration(prod, namespace, host, "true", true).route,
    { pattern: host, custom_domain: true });
  for (const existing of ["intloom.ai", "www.intloom.ai", "other.example.com"])
    assert.throws(() => configuration(prod, namespace, existing, "true", true), /hostname change/);
  assert.equal(live.workers_dev, false);
  assert.equal(live.vars.PUBLISH_PAUSED, "true");
  assert.equal(trial.route, undefined);
  assert.equal(trial.workers_dev, true);
  assert.equal(trial.vars.PUBLISH_PAUSED, "false");
  assert.notEqual(live.ratelimits[0].namespace_id, trial.ratelimits[0].namespace_id);
  assert.deepEqual(trial.kv_namespaces, [{ binding: "TRIPS", id: testID }]);
  assert.deepEqual(live.kv_namespaces, [{ binding: "TRIPS", id: namespace }]);
  for (const invalid of ["", "*.example.com", "https://example.com", "example.org/x", "a.workers.dev"])
    assert.throws(() => configuration(prod, namespace, invalid, "true"));
  assert.throws(() => configuration(prod, namespace, host, "1"));
});

const liveID = "a".repeat(32);
const previewID = "b".repeat(32);
const previewName = "trip-guide-h5-pr-24";
const previewKV = { title: previewName + "-trips", id: previewID };
const settingsPath = "/workers/scripts/" + previewName + "/settings";
const kvPath = "/storage/kv/namespaces/" + previewID;
const markerPath = kvPath + "/values/trip-guide-preview-owner";

function settings(name, id) {
  const config = configuration(name, id, "trip.intloom.ai", "true");
  return { bindings: [
    { type: "plain_text", name: "TRIP_GUIDE_OWNER", text: config.vars.TRIP_GUIDE_OWNER },
    { type: "kv_namespace", name: "TRIPS", namespace_id: config.kv_namespaces[0].id },
  ] };
}

test("routine production checks just the installed Worker and its pinned binding", async () => {
  const name = workerName("bootstrap", "");
  assert.equal(name, workerName("production", ""));
  const read = async (path, method = "GET") => {
    assert.equal(method, "GET");
    assert.equal(path, "/workers/scripts/trip-guide-h5/settings");
    return settings(name, liveID);
  };
  const list = () => assert.fail("routine deployment must not enumerate KV");
  assert.equal(await releaseNamespace("production", "", liveID, read, list), liveID);
  await assert.rejects(releaseNamespace("production", "", previewID, read, list), /TRIPS binding/);
  await assert.rejects(releaseNamespace("production", "", liveID, () => null, list), /bootstrap/);
  const initial = () => [{ title: "trip-guide-h5-trips", id: liveID }];
  assert.equal(await releaseNamespace("bootstrap", "", liveID, () => null, initial), liveID);
  await assert.rejects(releaseNamespace("bootstrap", "", previewID, () => null, initial), /Wrong production/);
  await assert.rejects(releaseNamespace("bootstrap", "", liveID, () => ({ bindings: [] }), initial), /owner/);
});

test("a preview records ownership on creation and can retry after either partial operation", async () => {
  let worker = null, kv, marker;
  let interrupt = true;
  const calls = [];
  const api = async (path, method = "GET", data) => {
    calls.push(method + " " + path);
    if (path === settingsPath) return worker;
    if (method === "POST") {
      assert.equal(path, "/storage/kv/namespaces");
      assert.deepEqual(data, { title: previewKV.title });
      kv = previewKV;
      return kv;
    }
    if (path === markerPath && method === "PUT") marker = data;
    if (path === markerPath && method === "GET") return marker;
    if (path === "/workers/workers/" + previewName && method === "DELETE") worker = null;
    if (path === kvPath && method === "DELETE") {
      if (interrupt) throw new Error("interrupted");
      kv = undefined;
    }
  };
  const run = (channel) => releaseNamespace(channel, "24", liveID, api, () => kv ? [kv] : []);
  assert.equal(await run("preview"), previewID);
  assert.equal(marker, "ole3021/trip-guide-h5/" + previewName + "/" + previewID);
  assert.equal(await run("preview"), previewID);
  worker = settings(previewName, previewID);
  assert.equal(await run("preview"), previewID);
  assert.equal(calls.filter((line) => line.startsWith("POST")).length, 1);
  await assert.rejects(run("cleanup"), /interrupted/);
  assert.deepEqual(calls.slice(-2), ["DELETE /workers/workers/" + previewName, "DELETE " + kvPath]);
  assert.equal(worker, null);
  interrupt = false;
  assert.equal(await run("cleanup"), previewID);
  assert.deepEqual(calls.slice(-3), ["GET " + settingsPath, "GET " + markerPath, "DELETE " + kvPath]);
  assert.equal(await run("cleanup"), undefined);
  assert.equal(calls.at(-1), "GET " + settingsPath);
});

test("a name collision, missing marker or binding mismatch never permits a change", async () => {
  for (const channel of ["preview", "cleanup"]) {
    for (const worker of [null, { bindings: [] }, settings("other", previewID),
      settings(previewName, liveID), settings(previewName, previewID)]) {
      const calls = [];
      const api = async (path, method = "GET") => {
        calls.push(method);
        return path === settingsPath ? worker : "other-project";
      };
      await assert.rejects(releaseNamespace(channel, "24", liveID, api, () => [previewKV]),
        /unmarked|owner|TRIPS binding/);
      assert.ok(calls.every((method) => method === "GET"));
    }
  }
});
