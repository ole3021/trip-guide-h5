import assert from "node:assert/strict";
import test from "node:test";
import { target } from "../scripts/deploy-target.mjs";
import { configuration, namespaceID, previewURL, releaseNamespace, workerName } from "../scripts/deploy.mjs";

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

const closedRun = {
  ...run,
  path: ".github/workflows/preview-closed.yml",
  display_title: "pr-24",
  pull_requests: [],
};

test("a close signal only cleans its same-repo preview while the PR is still closed", () => {
  const closed = { ...pull, state: "closed" };
  const select = (live, changes) => target({ workflow_run: { ...closedRun, ...changes } }, repo, (path) => {
    assert.equal(path, "pulls/24");
    return live;
  });
  assert.deepEqual(select(closed), { channel: "cleanup", pr: 24 });
  assert.deepEqual(select(closed, { pull_requests: run.pull_requests }), { channel: "cleanup", pr: 24 });
  assert.equal(select(pull), undefined);
  assert.equal(select({ ...closed, base: { ref: "other" } }), undefined);
  assert.equal(select({ ...closed, head: { repo: { full_name: "fork/repo" } } }), undefined);
  assert.equal(select({ ...closed, head: { repo: null } }), undefined);
});

test("untrusted and malformed close signals cannot select a deployment or a deletion", () => {
  const unexpected = () => assert.fail("Unexpected GitHub API lookup");
  for (const change of [
    { conclusion: "failure" }, { conclusion: "skipped" }, { path: "another.yml" },
    { event: "push", head_branch: "main" }, { event: "workflow_dispatch" },
    { head_repository: { full_name: "fork/repo" } }, { pull_requests: [{ number: 25 }] },
  ]) assert.equal(target({ workflow_run: { ...closedRun, ...change } }, repo, unexpected), undefined);
  assert.equal(target({ action: "closed", pull_request: { number: 24 } }, repo, unexpected), undefined);
  for (const display_title of ["", "pr-0", "pr-024", "pr-24\n", "pr-123456789", "../pr-24", "production"]) {
    assert.throws(() => target({ workflow_run: { ...closedRun, display_title } }, repo, unexpected), /invalid preview/);
  }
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
  assert.equal(workerName("preview", "25"), preview);
  assert.equal(preview, "trip-guide-h5-preview");
  assert.throws(() => namespaceID(list, prod, testID));
  assert.throws(() => namespaceID(list, prod, ""));
  assert.throws(() => namespaceID(list, preview, testID));

  const host = "trip.intloom.ai";
  const live = configuration(prod, namespace, host, "true");
  const parent = configuration(preview, testID, host, "false");
  const trial = configuration(preview, testID, host, "false", false, "24");
  assert.equal(live.route, undefined);
  assert.equal(live.routes, undefined);
  assert.deepEqual(configuration(prod, namespace, host, "true", true).route,
    { pattern: host, custom_domain: true });
  for (const existing of ["intloom.ai", "www.intloom.ai", "other.example.com"])
    assert.throws(() => configuration(prod, namespace, existing, "true", true), /hostname change/);
  assert.equal(live.workers_dev, false);
  assert.equal(live.preview_urls, false);
  assert.equal(live.vars.TRIP_GUIDE_PREVIEW, undefined);
  assert.equal(live.previews, undefined);
  assert.equal(parent.vars.TRIP_GUIDE_PREVIEW, "base");
  assert.equal(parent.preview_urls, true);
  assert.equal(parent.previews, undefined);
  assert.equal(trial.assets.binding, "ASSETS");
  assert.equal(trial.previews.vars.TRIP_GUIDE_PREVIEW, "pr-24");
  assert.deepEqual(trial.previews.kv_namespaces, [{ binding: "TRIPS", id: testID }]);
  assert.deepEqual(trial.previews.ratelimits, trial.ratelimits);
  assert.notEqual(trial.previews.ratelimits[0].namespace_id,
    configuration(preview, testID, host, "false", false, "25").previews.ratelimits[0].namespace_id);
  assert.throws(() => configuration(prod, namespace, host, "true", false, "24"));
  assert.throws(() => configuration("unrelated", testID, host, "true"));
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
const previewName = "trip-guide-h5-preview";
const previewKV = { title: previewName + "-trips", id: previewID };
const settingsPath = "/workers/scripts/" + previewName + "/settings";

function settings(name, id) {
  const config = configuration(name, id, "trip.intloom.ai", "true");
  return { bindings: [
    ...Object.entries(config.vars).map(([name, text]) => ({ type: "plain_text", name, text })),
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

test("only local bootstrap can migrate the named sandbox with its original binding", async () => {
  const productionKV = { title: "trip-guide-h5-trips", id: liveID };
  const list = () => [previewKV, productionKV];
  const old = { bindings: [
    { type: "plain_text", name: "TRIP_GUIDE_OWNER", text: "ole3021/trip-guide-h5/trip-guide-h5-pr-4" },
    { type: "kv_namespace", name: "TRIPS", namespace_id: previewID },
  ] };
  const bootstrap = (reader, names = list) =>
    releaseNamespace("bootstrap-preview", "", liveID, reader, names, previewID);
  assert.equal(await bootstrap(() => old), previewID);
  assert.equal(await bootstrap(() => settings(previewName, previewID)), previewID);
  await assert.rejects(bootstrap(() => old, () => [productionKV]), /Wrong bootstrap/);
  await assert.rejects(bootstrap(() => old, () => [previewKV]), /Wrong production/);
  await assert.rejects(bootstrap(() => null), /fixed Worker/);
  for (const channel of ["preview", "cleanup"]) {
    await assert.rejects(releaseNamespace(channel, "4", liveID, () => old, list, previewID), /owner/);
  }
  old.bindings[1].namespace_id = liveID;
  await assert.rejects(bootstrap(() => old), /TRIPS binding/);
  old.bindings[0].text = "ole3021/trip-guide-h5/trip-guide-h5-pr-5";
  await assert.rejects(bootstrap(() => old), /owner/);
});

test("CI addresses the fixed Worker and closes only the named Preview, even on retry", async () => {
  const calls = [];
  const api = async (path, method = "GET") => {
    calls.push(method + " " + path);
    if (path === settingsPath) return settings(previewName, previewID);
    return null;
  };
  const list = () => assert.fail("Preview CI must not enumerate namespaces");
  const run = (channel, pr) => releaseNamespace(channel, pr, liveID, api, list, previewID);
  assert.equal(await run("preview", "24"), previewID);
  assert.equal(await run("preview", "25"), previewID);
  await run("cleanup", "24");
  await run("cleanup", "24");
  const read = "GET " + settingsPath;
  const deletion = "DELETE /workers/workers/trip-guide-h5-preview/previews/pr-24";
  assert.deepEqual(calls, [read, read, read, deletion, read, deletion]);
});

test("missing parent, mismatched owner, unsafe mode or wrong namespace blocks all mutations", async () => {
  const wrongMode = settings(previewName, previewID);
  wrongMode.bindings.find((b) => b.name === "TRIP_GUIDE_PREVIEW").text = "pr-24";
  const list = () => assert.fail("CI must not enumerate KV");
  for (const channel of ["preview", "cleanup"]) {
    for (const worker of [null, { bindings: [] }, settings("trip-guide-h5", liveID),
      settings(previewName, liveID), wrongMode]) {
      const api = (path, method = "GET") => {
        assert.equal(path, settingsPath);
        assert.equal(method, "GET");
        return worker;
      };
      await assert.rejects(releaseNamespace(channel, "24", liveID, api, list, previewID),
        /fixed Worker|owner|TRIPS binding|preview parent/);
    }
    const forbidden = () => assert.fail("Unsafe namespace IDs must stop before network access");
    await assert.rejects(releaseNamespace(channel, "24", liveID, forbidden, list, liveID), /production KV/);
    await assert.rejects(releaseNamespace(channel, "24", liveID, forbidden, list), /TRIPS_PREVIEW_KV_ID/);
    await assert.rejects(releaseNamespace(channel, "24", "", forbidden, list, previewID), /TRIPS_KV_ID/);
  }
});

test("publish a stable Preview URL for the correct parent and PR only", () => {
  const url = "https://pr-24-trip-guide-h5-preview.example.workers.dev";
  const record = {
    worker_name: previewName, preview_name: "pr-24", deployment_id: "example",
    preview_urls: [url + "/"], deployment_urls: ["https://unique.example.workers.dev"],
  };
  assert.equal(previewURL(record, "24"), url);
  assert.throws(() => previewURL(record, "25"));
  assert.throws(() => previewURL({ ...record, worker_name: "trip-guide-h5" }, "24"));
  for (const invalid of [url + ".other.com", url.replace("pr-24-", ""), url.replace("pr-24-", "pr-25-")])
    assert.throws(() => previewURL({ ...record, preview_urls: [invalid] }, "24"));
});
