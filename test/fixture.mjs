import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { guideSchema } from "../src/reader.js";

const sample = JSON.parse(await readFile("fixtures/suzhou.json", "utf8"));
export function fixture(mode, customize) {
  const { version, ...g } = structuredClone(sample);
  g.title = "两天慢慢走，看看河边的日常和老城清晨的倒影";
  g.mode = mode;
  g.example = false;
  if (mode === "day") g.dayCount = 3;
  for (const group of g.groups) {
    delete group.date;
    group.unordered = mode === "free";
  }
  for (const a of g.arrangements) {
    delete a.announcement;
    delete a.session;
    delete a.suggested;
    if (a.booking) {
      a.booking = { basis: "user", ...(mode === "day" ? { window: a.booking.window } : {}) };
      a.idea = "预约范围为仅限本人。" + a.idea;
    }
  }
  g.sources = g.sources.filter((s) => g.activities.some((a) => a.facts.some((f) => f.sourceId === s.id)));
  for (const p of g.places) delete p.point;
  customize?.(g);
  const full = { ...g, version: createHash("sha256").update(JSON.stringify(g)).digest("hex") };
  guideSchema.parse(full);
  return full;
}
