import assert from "node:assert/strict";
import test from "node:test";
import { target } from "../scripts/deploy-target.mjs";
import { configuration, namespaceID, workerName } from "../scripts/deploy.mjs";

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

  const host = "travel.example.com";
  const live = configuration(prod, namespace, host, "true");
  const trial = configuration(preview, testID, host, "false");
  assert.deepEqual(live.route, { pattern: host, custom_domain: true });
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
