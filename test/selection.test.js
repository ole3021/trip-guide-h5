import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guideSchema, choicesFor } from "../src/reader.js";
import { encode, decode, link, parse } from "../src/share.js";
import { conditions, presentation, timing } from "../src/presentation.js";
const g = guideSchema.parse(JSON.parse(readFileSync("fixtures/suzhou.json")));
const original = g.groups.map((x) => x.selected);
function* subsets(remaining, selected = []) {
  yield selected;
  for (const id of remaining)
    yield* subsets(
      remaining.filter((x) => x !== id),
      [...selected, id],
    );
}
test("all 8150 ordered subsets have distinct codes and restore empty groups", () => {
  const codes = new Set();
  for (const second of subsets(g.groups[1].pool)) {
    for (const first of subsets(g.groups[0].pool)) {
      for (const last of subsets(g.groups[2].pool)) {
        const rows = [first, second, last];
        const code = encode(g, rows);
        assert.deepEqual(decode(g, code), rows);
        codes.add(code);
      }
    }
    for (const forId of ["listen", "afternoon"]) {
      const opts = choicesFor(g, g.groups[1], { forId, selected: second, feature: "tea" });
      assert.deepEqual(opts, [{ id: "tea", selected: second.includes("tea") }]);
    }
  }
  assert.equal(codes.size, 8150);
});
test("links and codes reject invalid selections, mismatched versions, malformed characters and checksums", () => {
  const code = encode(g, original);
  assert.deepEqual(decode(g, code.toLowerCase().split("").join("-")), original);
  for (const wrong of [
    null,
    "",
    code + "2",
    code.slice(0, -1) + "I",
    code.slice(0, -1) + (code.endsWith("3") ? "4" : "3"),
  ])
    assert.throws(() => decode(g, wrong));
  for (const rows of [[], [["night", "night"], [], []], [[], ["dusk"], []]])
    assert.throws(() => encode(g, rows));
  const href = link(g, original, "http://127.0.0.1:4173/g/guide?preview=true");
  assert.ok(!href.includes("preview"));
  assert.deepEqual(parse(g, href), original);
  for (const bad of [href + "&s=" + code, href.split("&s=")[0], href.replace(g.version, "0".repeat(64))])
    assert.throws(() => parse(g, bad));
  assert.equal(parse(g, "file:///guide.html"), null);
});
test("material timing survives when a selected item has no suggested arrival", () => {
  const a = { start: "11:00", end: "12:00" };
  for (const fixed of [
    { booking: { basis: "user", window: a } },
    { session: a },
    { fixedWindow: a },
    { entryTime: a.start },
  ]) {
    assert.match(timing(fixed).label, /11:00/);
    assert.match(conditions({ ...fixed, suggested: a }, { facts: [] }).join(" "), /11:00/);
  }
  assert.equal(timing({ retained: true }).label, "原定保留");
  assert.equal(timing({}).label, "时间自选");
});
test("day copy follows selections without altering the original", () => {
  const { summary, row, activity } = presentation(g);
  assert.equal(summary(1, original[1]).brief, g.groups[1].advice);
  assert.doesNotMatch(summary(1, ["exhibit", "afternoon"]).brief, /听|书场/);
  assert.equal(summary(1, []).name, "自由安排");
  assert.match(conditions(row("night"), activity("night")).join(" "), /待核实/);
  assert.equal(activity("exhibit").placeId, activity("listen").placeId);
  assert.match(conditions(row("exhibit"), activity("exhibit")).join(" "), /16:30/);
});
