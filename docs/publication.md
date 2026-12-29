# Online guides

## Delivery and verification plan

| Stage | Delivered in code | How to check |
| --- | --- | --- |
| Service | Version 3 schema, Worker routes, KV expiration, request limits and pause switch | `bun run check` exercises validation, credentials, retries, lifecycle and a local Worker. Provisioning is a separate release step. |
| Reader | One site for every ID, availability states, search, actions, sharing, offline reading and position | Chromium runs in the check suite. Repeat the mobile tests in WebKit below. Check the native share sheet, dialer and map providers on a phone before release. |
| Loom | Local files first, explicit sharing setting, privacy checks, automatic publish, retry, replacement and deletion | Run the integration command below with the matching Loom. A normal Loom check also simulates a service outage. |
| CI and release | Build, test, package, isolated previews, production, cleanup, stale revision checks and rollback instructions | Rehearse with the [operations guide](operations.md). Verify real preview creation and cleanup once the workflow is on the default branch and credentials are available. |
| Launch | DNS and account prerequisites, monitoring instructions and emergency pause | Configure the existing account, hostname, environment credentials and available alerts. Exercise the entire flow on a synthetic guide and confirm isolation before using real data. |

## Local integration

Build the [matching Trip Guide](../scripts/build.js) with its own documented Intloom dependencies installed. From this directory run the following commands after `bun install --frozen-lockfile` and browser installation.

```sh
bun run check
bun run test:integration ../trip-guide
node_modules/.bin/playwright-core install webkit
BROWSER=webkit node test/ux.browser.mjs
BROWSER=webkit node test/online.browser.mjs
```

The integration test starts a fresh loopback Worker and runs the producer's checks with a scripted model and research provider. It compares the public API response with the actual saved guide, restarts the Kernel, replays the publication, updates the same link and deletes it. The browser test separately uses a local Worker to verify a new offline tab, cache isolation, stale reads, expiry and deletion.

For manual use start `bun run dev:worker`. In a disposable local Loom setup, pass the printed loopback origin to the `online` entry, for example `enable http://127.0.0.1:8787 Asia/Shanghai`. Use `disable` when finished. Deployed services require a trusted HTTPS origin. The setting persists across trips for the same build path and Intloom data directory.

## Wire contract

The Worker serves a single static reader at `/t/<id>`. It issues no index of guides. The API supports the following operations.

| Request | Authorization | Successful response |
| --- | --- | --- |
| `POST /api/trips` | Private `Idempotency-Key` from the Loom | 201 with metadata and `managementToken`, or 200 on replay |
| `GET /api/trips/<id>` | Link | 200 with metadata and `guide` |
| `PUT /api/trips/<id>` | `Authorization: Bearer <managementToken>` | 200 with metadata, retaining the original expiry |
| `DELETE /api/trips/<id>` | Same bearer token | 204, including a retry while the deletion marker exists |

Metadata contains `id`, `url`, `schemaVersion`, `createdAt`, `updatedAt`, `expiresAt` and `timeZone`. Timestamps use UTC. POST and PUT accept only UTF-8 `application/json` up to 512 KiB, with a required `guide` and optional destination `timeZone`. Send the original version 3 guide with its property order intact. The build emits `dist/publication.schema.json` and a precompiled validator. The Worker also checks references, dates, content limits and the producer's digest. Other schema versions return 422 until a matching reader and validator are available.

For each creation the Loom generates a fresh 32-byte random key encoded as 64 lowercase hex digits. Keep it secret and reuse it only to retry the same publication. Separate digest inputs derive a 128-bit link ID and 256-bit management token. A lost creation response can be recovered with the same key and original payload. A conflicting payload returns 409. KV stores only the token digest alongside the record. After deletion only a deletion marker and digest remain until expiry.

The Loom keeps the pending key or receipt in its local Store. Protect the Intloom data directory. Lost credentials cannot be recovered from the public link. Use the original Run ID with `show`, `update` or `delete`. A failed upload leaves the local files intact. Use `publish` with the saved guide to retry. After expiry a new publication gets a fresh link if its dates still qualify.

## Lifetime, privacy and reliability

- The server retains a dated trip through seven complete local calendar days after its final day. An undated guide lasts 30 days. Both are capped at 90 days from creation. Reads and updates leave expiry unchanged. Supply a destination time zone. When omitted, the Worker uses Asia/Shanghai if every available point prefers GCJ02 and at least one exists, otherwise UTC.
- Anyone with the URL can copy or forward all public content. The Loom projects the public fields and rejects recognized sensitive patterns. Check names, bookings, private locations and source URLs yourself. A filter can miss identifying details in ordinary prose. Prefix a sensitive planning request with `/private` to keep it out of automatic publication. The Worker cannot prove a request came from a particular Loom.
- Writes share a limit of 12 requests per minute per IP per location. Respect `Retry-After` on 429 and temporary 503 responses. Pausing new publications leaves reads, updates and deletion available. KV can briefly return old or missing data after writes. Avoid concurrent edits and allow replication before retrying. There is no transactional ordering across regions.
- The browser caches the application and up to 12 public guide responses. A temporary miss can use an unexpired copy with a warning. A 410 evicts the guide. A missing or already purged record can return 404. Storage may be unavailable or evicted. The online reader does not offer a permanent HTML export.
- The automated compressed budget for the initial shell and script is 110 KiB, excluding guide data and the optional map. Mobile LCP at or below 2.5 seconds at the 75th percentile is a field target. Local throttled runs cannot establish it.
