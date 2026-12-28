// Each occurrence has its own timing and requirements, even when it shares an activity or place.
export const timeSpan = (t) => t.start + "–" + t.end;
export function duration(minutes) {
  if (minutes < 60) return minutes + " 分钟";
  const remainder = minutes % 60;
  return Math.floor(minutes / 60) + " 小时" + (remainder ? " " + remainder + " 分" : "");
}

export function conditions(a, info) {
  const notes = [];
  if (a.pending) notes.push("待核实 · " + a.pending);
  notes.push(...timing(a).remaining);
  for (const fact of info.facts) {
    if (fact.lastAdmission) notes.push(fact.lastAdmission + " 停止入场");
  }
  if (a.announcement) notes.push(a.announcement.caveat);
  return [...new Set(notes)];
}

export function presentation(guide) {
  const index = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const places = index(guide.places),
    items = index(guide.arrangements),
    acts = index(guide.activities);
  const row = (k) => items[k],
    activity = (k) => acts[row(k).activityId],
    place = (k) => places[activity(k).placeId];
  function shortAction(k) {
    const title = activity(k).name.split(" · ").at(-1);
    return title.length > 9 ? "这项活动" : title;
  }
  function summary(i, selected) {
    const group = guide.groups[i];
    const changed = JSON.stringify(selected) !== JSON.stringify(group.selected);
    const areas = [...new Set(selected.map((k) => place(k)?.area).filter(Boolean))];
    if (!changed) return { name: group.title, brief: group.advice };
    if (!selected.length) return { name: "自由安排", brief: "" };
    const name = areas.length && areas.length <= 2 ? areas.join("与") : "当前安排";
    const added = selected.filter((k) => !group.selected.includes(k));
    let preview = "";
    if (added.length === 1) {
      const item = row(added[0]);
      preview = activity(added[0]).name + (item.pending ? "（待核实）" : "") +
        "约 " + duration(item.durationMinutes) + "。";
    }
    if (group.unordered) return { name, brief: preview };
    const minutes = selected.reduce((m, k) => m + row(k).durationMinutes, 0);
    return { name, brief: preview + "活动用时约 " + duration(minutes) + "，不含转场。" };
  }
  return { places, row, activity, place, shortAction, summary };
}

export function timing(a) {
  const fixed = [];
  if (a.booking)
    fixed.push(
      (a.booking.basis === "simulated" ? "模拟预约" : "原预约") +
        (a.booking.window ? " " + timeSpan(a.booking.window) : ""),
    );
  if (a.fixedWindow) fixed.push("固定时段 " + timeSpan(a.fixedWindow));
  if (a.entryTime) fixed.push(a.entryTime + " 入场");
  if (a.session) fixed.push("场次 " + timeSpan(a.session));
  if (a.retained && !a.booking && !a.entryTime && !a.fixedWindow) fixed.push("原定保留");
  const label = a.suggested ? "建议到达" : fixed.shift() || "时间自选";
  return { start: a.suggested?.start, label, remaining: fixed };
}
