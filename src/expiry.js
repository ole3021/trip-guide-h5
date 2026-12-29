const day = 86_400_000;

export function destinationZone(guide, supplied) {
  if (supplied !== undefined) {
    if (supplied !== "UTC" && !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/.test(supplied)) return null;
    try {
      return new Intl.DateTimeFormat("en", { timeZone: supplied }).resolvedOptions().timeZone;
    } catch {
      return null;
    }
  }
  const points = guide.places.map((p) => p.point).filter(Boolean);
  return points.length && points.every((p) => p.preferredSystem === "GCJ02") ? "Asia/Shanghai" : "UTC";
}

// First second outside the seventh full local day following the final visit.
// Search calendar dates instead of assuming that every local day is 24 hours.
export function expiration(created, lastDate, timeZone) {
  if (!lastDate) return created + 30 * day;
  const boundary = Date.parse(lastDate + "T00:00:00Z") + 8 * day;
  const cap = created + 90 * day;
  if (boundary - day > cap) return cap;
  if (boundary + day <= created) return created;
  const target = new Date(boundary).toISOString().slice(0, 10);
  const format = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  let lo = boundary - day;
  let hi = boundary + day;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (format.format(mid) < target) lo = mid;
    else hi = mid;
  }
  return Math.min(hi, cap);
}
