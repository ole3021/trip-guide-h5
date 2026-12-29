# Operating the online reader

GitHub Actions owns releases. Leave Cloudflare Workers Builds disconnected. The checked-in [Wrangler configuration](../wrangler.jsonc) uses local KV for development. The release script generates a temporary configuration under `.wrangler/` and binds only the target namespace.

## Prepare the existing Cloudflare account

1. Check the account ID, Workers plan, available [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [KV limits](https://developers.cloudflare.com/kv/platform/limits/). Register a workers.dev subdomain for previews. Reserve the `trip-guide-h5-pr-<number>` Worker names and matching `-trips` KV names exclusively for this repository. Closing a PR deletes those resources.
2. Create a dedicated KV namespace named `trip-guide-h5-trips` for production. Record its ID. Choose an unused [custom hostname](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) in an active zone owned by the account. Check DNS records and existing routes first. Wrangler attaches that hostname on production deploy.
3. In GitHub, create `preview` and `production` environments. Restrict each to deployments from the `main` branch. No manual reviewer is required. Store deployment credentials as **environment secrets** with separate scoped API tokens. Keep account-wide credentials out of repository secrets, check workflows, client bundles and Loom packages.
4. Configure the following settings. Production release requires the exact namespace title and ID plus a confirmed hostname. Run the production deployment again after correcting missing settings.

| Setting | Location | Value |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Secret in each environment | Selected account ID |
| `CLOUDFLARE_API_TOKEN` | Secret in each environment | Limit to the selected account. Grant Workers Scripts edit and Workers KV Storage edit. For production, grant zone read and Workers Routes edit for the selected zone. |
| `TRIPS_KV_ID` | Production variable | ID of `trip-guide-h5-trips` |
| `TRIPS_HOSTNAME` | Production variable | Hostname only, without protocol, path or wildcard |
| `PUBLISH_PAUSED` | Optional variable in either environment | `true` stops new publications on the next deployment. Default `false`. |

A preview Worker has no production bindings or Cloudflare credentials. Account-level management tokens can have broader access than the running Worker. Protect `main`, review workflow changes and restrict who can edit environments. Preview URLs are public. Use only synthetic guides for testing.

## How changes reach Cloudflare

- [Check Trip Guide](../.github/workflows/check.yml) runs on PRs and pushes to `main`. Manual checks never deploy. Tests and Wrangler packaging run without Cloudflare secrets. Forks get checks only.
- [Deploy Trip Guide](../.github/workflows/deploy.yml) runs on the default branch after successful checks. It uses deployment code, lockfile and configuration from `main`. An eligible run supplies prebuilt Worker and site files. No PR install or build script runs with deployment credentials. This workflow needs to exist on `main` before the first automatic preview. See [GitHub's security guidance](https://docs.github.com/en/actions/reference/security/secure-use).
- The deployment queue serializes updates per PR and separately for production. A live GitHub lookup rejects superseded commits, closed PRs and changed targets. The script records the commit, Worker version and URL in the job summary. It compares the deployed `sw.js` with the build, then links a successful preview through a commit status. A failed verification needs investigation because the deployment may already be live.
- For each same-repository PR into `main`, the script creates or updates `trip-guide-h5-pr-<number>` and its own KV namespace. The PR keeps its URL and data across updates. Closing it removes both resources. The cleanup job reads the live PR state before deleting and never checks out PR code. Missing preview credentials emit a warning. After restoring credentials, rerun any skipped cleanup and confirm removal in the dashboard.
- A push to `main` replaces `trip-guide-h5` only after its own checks pass. The production Worker serves the custom hostname with workers.dev and version URLs disabled. Release configuration changes in PRs take effect after merging.

## Verify before release

Run the checks from the repository root. The dry run packages the Worker locally.

```sh
bun run check
node_modules/.bin/wrangler deploy --dry-run --outdir dist/worker --upload-source-maps=false
node test/rollout.mjs
```

For the first preview before the workflow reaches `main`, an authorized maintainer can run `node scripts/deploy.mjs preview "$PR_NUMBER" "$(git rev-parse HEAD)"` after those commands on a clean, reviewed PR head. Select the account explicitly with `CLOUDFLARE_ACCOUNT_ID` and authenticate Wrangler first. This creates public resources. If automatic cleanup is unavailable, delete only that PR's Worker and KV in the dashboard after closing.

On the preview, publish a synthetic undated guide through Trip Guide. Verify the link and expiry, re-open offline, update the same link and delete the guide. Check that an unauthorized update fails. Allow at least one second between writes to a key and allow time for [KV replication](https://developers.cloudflare.com/kv/concepts/how-kv-works/). Verify that the preview ID is absent in production when production is available. Check a representative publication against the account's CPU limit.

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
