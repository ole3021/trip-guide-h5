# Trip Guide H5

Read a [Trip Guide](https://github.com/ole3021/trip-guide) in a browser, compare activities and send someone a snapshot of your choices. The Chinese reader supports local files and expiring links. The Loom creates and validates the itinerary, saves it locally, then publishes the public guide when sharing is enabled.

## Read an online guide

Open the link returned by the Loom. Anyone with it can read the entire guide, including alternatives. No account is required. The reader shows the expiry and remembers the last group on this browser. After a successful first visit it can reopen a saved copy offline when browser storage is available. Check for updates when back online.

- Use **全程** to search across groups, find lodging or food, and jump to a date or section. Return to the top from a long itinerary.
- Copy names and addresses. Map links use the point's coordinate system. Only clearly labelled, sourced public service numbers get a call action.
- Use **分享** to share through the device, copy a link or scan a locally generated QR code. The base link follows updates. A link with edited choices ties the selection to a guide version. Opening it never changes the published guide.
- The page loads the itinerary first and defers the Suzhou street extract. Offline copies can be stale. Deletion cannot recall a copy on a disconnected device.

See [publication and integration](docs/publication.md) for the API, privacy limits and local end-to-end tests. See [operations](docs/operations.md) for account setup, previews, releases and rollback.

## Run the local file reader

Use Git, Bun 1.4.4 and Node.js 26.4 or later in the 26.x line.

```sh
bun install --frozen-lockfile
bun run start
```

Open [the reader](http://127.0.0.1:4173/). It starts on the second day of a historical Suzhou example, with a museum, a performance and a riverside walk. This example has simulated reservations. Set `PORT` to change the loopback port.

Choose **打开指南** at the bottom of the page to import a local `guide.json`. You can also load one or more files at startup. Each imported guide gets a separate URL printed in the terminal.

```sh
bun run start ../trip-guide/.local/handoff/guide.json
```

The first build obtains the trusted version 3 reader from a [pinned Trip Guide revision](scripts/build.js). It uses the Git objects in a sibling checkout when available, otherwise it fetches the exact commit into `.local/upstream`. Subsequent builds can reuse those objects. After building, `node server.js [guide.json ...]` starts without a network connection. The local file reader does not publish imports. Run `bun run dev:worker` separately for the online API and reader with local KV.

## Use the guide

- Focus on one day, area or free list. **全程** shows all groups. A day can have a number without a calendar date. Edited groups use their current selections in the overview, preparation notes and share preview. **原推荐说明** keeps the original suggestions.
- Open an activity for practical details, notes, sources and related choices. Swipe across an activity for a shortcut. Browsing, filtering and swiping through alternatives leave your selection intact. An activity already in the group is marked as selected.
- Replace one activity or add another beside it. **全部活动** also includes unlinked activities. A pending item requires acknowledgement before adding it and remains marked **待核实** in the list, editor, map and shared copy. It cannot directly replace a selected item.
- Use the **…** menu to remove activities, leave a group empty, undo or restore. In ordered groups use the drag handle or up/down buttons. Edits preserve published times. Check the transfer after a change. The reader does not track attendance, recalculate a schedule or change any booking.
- The map and list share the same selections. One place can have multiple arrangements. Addresses remain readable without coordinates. A [local OpenStreetMap extract](src/maps/README.md) supplies streets in central Suzhou. Elsewhere the map shows relative positions, with no street basemap. Incompatible coordinate systems use separate layers. Locations are approximate.

## Share from the local file reader

**分享** exports the selected activities in all groups, their order and intentional empty groups. The recipient can make independent changes. Refreshing returns to the version originally opened.

| Method | Scope |
| --- | --- |
| 本机链接 | Open on this machine with the local service running. The URL identifies the stored version and carries a selection fragment. |
| 分享码 | Enter in a copy of the same guide, preview, then apply. The short version prefix and check character catch common mistakes. A full link checks the complete version. |
| 离线指南 | Send the downloaded HTML file to another device. Open it in a browser that allows local JavaScript. It contains the entire public guide including alternatives, map data and source links. Only open files you trust. |

Guide files stay under `.local/guides/` until you remove them. Anyone with access to the local service and the URL can read the stored guide. Selections live in the current page, the share fragment or an exported file. They are never written back to the stored guide. Map display and editing work offline. Opening an external reference visits its publisher.

## Local file boundary

`POST /guides` accepts the original UTF-8 version 3 JSON (up to 2 MiB) as `application/json` and returns `{"url":"/g/<version>"}`. Use the file produced by the Loom. The service validates references, public fields and the producer's digest over the original JSON property order. This verifies consistency, not authorship. A changed guide needs a new producer version. Text-only decisions and private Run files are outside this format. `GET /g/<version>` returns one self-contained HTML document.

## Verify

```sh
node_modules/.bin/playwright-core install --only-shell chromium
bun run check
```

The checks build the reader, exercise local imports, service restart and sharing in Node and Bun, and run Chromium journeys for reading, gestures, history, maps, filtered comparisons, edits and offline copies. They also exercise the API, local Wrangler, mobile sharing, expiry and deployment guards. Set `CHROMIUM_EXECUTABLE_PATH` to use an existing Chromium installation. For an additional WebKit run after building, install WebKit with Playwright and run `BROWSER=webkit node test/browser.mjs`.

The [fixture](fixtures/suzhou.json) is the unedited sample output of Trip Guide 0.1.0. Regenerate it with `bun run handoff` in a sibling Trip Guide checkout and compare `.local/handoff/guide.json` against the fixture when updating it.
