# Operating the online reader

GitHub Actions owns releases. Leave Cloudflare Workers Builds disconnected. The checked-in [Wrangler configuration](../wrangler.jsonc) uses local KV for development. The release script generates a temporary configuration under `.wrangler/` and binds only the target namespace.

## Prepare the existing Cloudflare account

1. Check the account ID, Workers plan, available [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [KV limits](https://developers.cloudflare.com/kv/platform/limits/). Register a workers.dev subdomain for previews. Keep one fixed preview Worker, `trip-guide-h5-preview`, and one dedicated namespace, `trip-guide-h5-preview-trips`. Reserve the [named Previews](https://developers.cloudflare.com/workers/previews/) `pr-<number>` on this Worker for the repository.
2. Create a dedicated KV namespace named `trip-guide-h5-trips` for production. Record its ID. Check that the [custom hostname](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) `trip.intloom.ai` is free in the active zone. Inspect existing DNS records, Worker routes and redirects before bootstrap. An unattended Wrangler domain deployment may replace a conflicting record.
3. In GitHub, create `preview` and `production` environments. Restrict each to deployments from the `main` branch. No manual reviewer is required. Store deployment credentials as **environment secrets** with separate scoped API tokens. Keep account-wide credentials out of repository secrets, check workflows, client bundles and Loom packages.
4. Use the [Workers permission scopes](https://developers.cloudflare.com/workers/authorization/workers/) below. Complete the one-time installation before configuring the routine production token. Rerun the production deployment after correcting missing settings.

| Setting | Location | Value |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Secret in each environment | Selected account ID |
| `CLOUDFLARE_API_TOKEN` | Production secret | Worker Editor scoped to the existing `trip-guide-h5` Worker. Regular deployments preserve the Custom Domain and check the live binding without listing namespaces. |
| `CLOUDFLARE_API_TOKEN` | Preview secret | Worker Editor scoped to the existing `trip-guide-h5-preview` Worker. No account-wide Worker administration, direct KV or zone permissions. |
| `TRIPS_KV_ID` | Variable in both environments | ID of `trip-guide-h5-trips`. Preview uses this only to reject a production binding. |
| `TRIPS_PREVIEW_KV_ID` | Preview variable | ID of `trip-guide-h5-preview-trips`. Must differ from `TRIPS_KV_ID`. |
| `TRIPS_HOSTNAME` | Production variable | `trip.intloom.ai` |
| `PUBLISH_PAUSED` | Optional variable in either environment | `true` stops new publications on the next deployment. Default `false`. |

The release script verifies the fixed Worker's `TRIP_GUIDE_OWNER` variable and `TRIPS` binding against the chosen environment. The preview parent must have `TRIP_GUIDE_PREVIEW=base`. It returns 404 for guide requests. Production has no preview variable. CI never creates or deletes a Worker or KV namespace.

Each named Preview has an explicit [Wrangler Previews configuration](https://developers.cloudflare.com/workers/previews/configuration/) for its preview KV binding, rate limiter and variables. The static reader comes from the same checked build. The guide API uses a `pr-<number>:` key prefix taken from the trusted deployment configuration. This keeps ordinary requests separate, but code deployed under one PR can still access the entire shared preview namespace. Use synthetic data only. Never put secrets in the preview parent or its Preview settings. Protect `main` and restrict who can push same-repository branches or edit environments.

## How changes reach Cloudflare

The Actions list identifies the target of each run. Look for `Quick checks · PR #<number> · <title>`, `Deploy preview · PR #<number>`, `Deploy production · main` or `Remove preview · PR #<number>`. When GitHub omits the associated PR, the cleanup title uses `pr-<number>` from the close signal. Keep this signal unchanged so cleanup and deployment share the same queue.

- [CI · Quick Checks](../.github/workflows/check.yml) runs on PRs and pushes to `main`. Manual checks never deploy. Tests and Wrangler packaging run without Cloudflare secrets. Forks get checks only.
- [Deploy · Website](../.github/workflows/deploy.yml) runs on the default branch after successful checks. It uses deployment code, lockfile and configuration from `main`. An eligible run supplies prebuilt Worker and site files. No PR install or build script runs with deployment credentials. This workflow needs to exist on `main` before the first automatic preview. See [GitHub's security guidance](https://docs.github.com/en/actions/reference/security/secure-use).
- The deployment queue serializes updates per PR and separately for production. A live GitHub lookup rejects superseded commits, closed PRs and changed targets. The script records the commit, Worker version and URL in the job summary. It compares the deployed `sw.js` and HTML with the build and checks the cache headers before linking the preview. The reader uses [no-transform](https://developers.cloudflare.com/web-analytics/faq/) to keep analytics scripts out of the HTML. The guide shell also requires `private, no-store`. A failed verification needs investigation because the deployment may already be live.
- For each same-repository PR into `main`, Wrangler creates or updates the named Preview `pr-<number>` under `trip-guide-h5-preview`. The **Site preview** status links to its stable workers.dev URL.
- When a PR closes, [Deploy · Preview Cleanup Request](../.github/workflows/preview-closed.yml) runs without credentials or checkout. It passes the PR number in its run name, since a closed PR may be absent from the associated PR list. [Deploy · Website](../.github/workflows/deploy.yml) receives the completed run on `main` via [workflow_run](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run). Keep GitHub's [default public repository policy](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target) enabled.
- Cleanup shares the PR's deployment queue. It checks the triggering workflow and repository, then queries GitHub to confirm the PR is closed, targets `main` and belongs to the same repository. It skips artifact downloads, verifies the fixed parent and binding, and [deletes only that Preview](https://developers.cloudflare.com/api/previews/methods/delete/) and its deployments. Its KV data expires on the usual schedule. If the PR reopens before expiry its data can become available again. If the close workflow was skipped, use the manual cleanup procedure below. For missing credentials, restore them and rerun the deployment job.
- A push to `main` replaces `trip-guide-h5` only after its own checks pass. The production Worker serves the custom hostname with workers.dev and version URLs disabled. Release configuration changes in PRs take effect after merging.

## Verify before release

Run the checks from the repository root. The dry run packages the Worker locally.

```sh
bun run check
node_modules/.bin/wrangler deploy --dry-run --outdir dist/worker --upload-source-maps=false
node test/rollout.mjs
```

### Fixed preview installation

In the local environment select `CLOUDFLARE_ACCOUNT_ID`, `TRIPS_KV_ID` and `TRIPS_PREVIEW_KV_ID`. Authenticate Wrangler with permission to inspect the two KV namespaces and deploy the preview parent. For the initial migration, rename the original `trip-guide-h5-pr-4` sandbox and its namespace to the fixed names above. Preserve the namespace ID and live binding. Only local bootstrap accepts this previous owner marker. Repeating the command checks the new owner and base marker.

```sh
node scripts/deploy.mjs bootstrap-preview '' "$(git rev-parse HEAD)"
```

Check that the preview parent serves no guides and refuses publications. Enable its dedicated GitHub environment. For a manual test from a trusted checkout with reviewed build artifacts, run `node scripts/deploy.mjs preview "$PR_NUMBER" "$(git rev-parse HEAD)"`. Use the stable Preview URL from Wrangler's output. If automatic cleanup is unavailable, confirm that the corresponding PR is closed and run `node scripts/deploy.mjs cleanup "$PR_NUMBER"`.

On the preview, publish a synthetic undated guide through Trip Guide. Verify the link and expiry, re-open offline, update the same link and delete the guide. Check that an unauthorized update fails. Allow at least one second between writes to a key and allow time for [KV replication](https://developers.cloudflare.com/kv/concepts/how-kv-works/). Verify that the preview ID is absent in production when production is available. Check a representative publication against the account's CPU limit.

### One-time production installation

After a successful preview, build and verify the intended production commit as above. Set `CLOUDFLARE_ACCOUNT_ID`, `TRIPS_KV_ID` and `TRIPS_HOSTNAME` in the local environment. Authenticate Wrangler with permission to create the Worker, list KV namespaces and configure the Custom Domain on the selected zone. Run the following local command only after verifying that the hostname is available.

```sh
PUBLISH_PAUSED=true node scripts/deploy.mjs bootstrap '' "$(git rev-parse HEAD)"
```

Bootstrap verifies the production namespace title and ID, deploys the Worker and attaches the hostname. Check HTTPS, the deployed version, and rejection of new publications while paused. Configure the production environment and scoped token. Use a checked production release to enable new publications and repeat the synthetic test. Routine releases supply the managed variables explicitly. Keep `PUBLISH_PAUSED` in sync with GitHub because a dashboard-only change is overwritten on the next deployment.

## Monitor and pause

- Watch request count, CPU and exceptions on the Worker's Metrics tab. In [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), group API events by `operation` and `status`. Compare successful POSTs (200 and 201) to all POSTs, GET failures to all GETs, and count 429s. Separate expected 404/410 responses from 5xx errors. Custom logs contain method and status only. Invocation logs and traces are off. Treat provider metadata and private URLs as sensitive.
- Watch [KV operations and storage](https://developers.cloudflare.com/kv/observability/metrics-analytics/) per namespace and across the account. Preview and production use separate data but share account allowances. The [write limiter](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) is approximate and applies per IP per Cloudflare location.
- In account Notifications and Billing, configure available usage alerts near 80% of each applicable allowance. Where supported, set a [Workers spending alert](https://developers.cloudflare.com/billing/manage/spend-management/) and an [account budget alert](https://developers.cloudflare.com/billing/manage/budget-alerts/) for the approved dollar thresholds and recipients. Record unsupported alerts and review those metrics directly. Delivery can lag and alerts do not cap charges.
- To stop new publications quickly, set `PUBLISH_PAUSED` to the string `true` in the affected Worker settings and deploy the change. Set the GitHub environment variable to match for subsequent releases. Confirm POST returns 503 with `PUBLISH_PAUSED` and an existing guide still loads. Updates and deletions remain available. Restore both values to `false` to resume.

## Roll back production

Find the last verified production version in the Actions summaries and Cloudflare deployment history. Check that the earlier reader accepts current guide data and the same production KV binding. Use **Workers & Pages → trip-guide-h5 → Deployments → Rollback**, or run the following with the correct account selected.

```sh
node_modules/.bin/wrangler rollback "$VERSION_ID" --name trip-guide-h5 --message "$REASON"
```

A [rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) changes served code and assets. KV contents and local browser copies remain in place. Recheck the pause setting, URL, offline refresh and an existing guide in a fresh browser. Record the incident and fix or revert the problematic change before the next push to `main`.
