import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Re-resolve the event after waiting for any deployment or cleanup ahead of this run.
export function target(event, repo, api) {
  const run = event.workflow_run;
  const cleanup = !run && event.action === "closed";
  if (!cleanup) {
    if (run?.conclusion !== "success" || run.path !== ".github/workflows/check.yml" ||
        run.head_repository?.full_name !== repo || !/^[a-f0-9]{40}$/.test(run.head_sha)) return;
    if (run.event === "push" && run.head_branch === "main") {
      if (api("git/ref/heads/main").object.sha === run.head_sha)
        return { channel: "production", sha: run.head_sha };
      return;
    }
    if (run.event !== "pull_request") return;
  }

  const pr = cleanup ? event.pull_request?.number : run.pull_requests[0]?.number;
  if (!Number.isSafeInteger(pr) || pr < 1) return;
  const { state, base, head } = api("pulls/" + pr);
  if (base.ref !== "main" || head.repo?.full_name !== repo) return;
  if (cleanup) {
    if (state === "closed") return { channel: "cleanup", pr };
  } else if (state === "open" && head.sha === run.head_sha) {
    return { channel: "preview", pr, sha: head.sha };
  }
}

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY;
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH));
  const result = target(event, repo, (path) =>
    JSON.parse(execFileSync("gh", ["api", "repos/" + repo + "/" + path])),
  );
  for (const [key, value] of Object.entries(result ?? {})) console.log(key + "=" + value);
  if (!result) console.error("Skipped stale or ineligible deployment.");
}
