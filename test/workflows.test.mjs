import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "bun:test";
import { YAML } from "bun";

function workflow(file) {
  return YAML.parse(readFileSync(new URL(`../.github/workflows/${file}.yml`, import.meta.url), "utf8"));
}

const check = workflow("check");
const closed = workflow("preview-closed");
const deploy = workflow("deploy");

test("website deployment listens for both upstream workflows by their exact names", () => {
  assert.equal(check.name, "CI · Quick Checks");
  assert.equal(closed.name, "Deploy · Preview Cleanup Request");
  assert.equal(deploy.name, "Deploy · Website");
  assert.deepEqual(deploy.on.workflow_run, {
    workflows: [check.name, closed.name],
    types: ["completed"],
  });
});

test("cleanup retains the PR identifier and the shared deployment queue", () => {
  assert.equal(closed["run-name"], "pr-${{ github.event.number }}");
  assert.deepEqual(closed.permissions, {});
  const group = deploy.jobs.deploy.concurrency.group;
  assert.ok(group.includes("github.event.workflow_run.display_title"));
  assert.ok(group.includes("format('pr-{0}', github.event.workflow_run.pull_requests[0].number)"));
});
