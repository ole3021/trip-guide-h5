import { startReader } from "./app.js";
import { setBasemap } from "./map.js";

const id = /^\/t\/([a-f0-9]{32})$/.exec(location.pathname)?.[1];
const endpoint = "/api/trips/" + id;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function message(heading, detail, retry = true) {
  const section = document.createElement("main");
  section.className = "link-status";
  section.innerHTML = "<small>TRIP GUIDE</small><h1></h1><p></p>";
  section.querySelector("h1").textContent = heading;
  section.querySelector("p").textContent = detail;
  if (retry) {
    const button = document.createElement("button");
    button.className = "mainbtn";
    button.textContent = "重新加载";
    button.onclick = () => location.reload();
    section.append(button);
  }
  document.querySelector("#page").replaceChildren(section);
}

// Deliberately cache public GET data only. Publishing and its secrets never
// pass through this browser. Storage can be disabled or full in private tabs.
async function storage(action) {
  try {
    const cache = await caches.open("trip-public-v3");
    return await action(cache);
  } catch {
    return null;
  }
}

async function cachedTrip() {
  return storage(async (cache) => {
    const response = await cache.match(endpoint);
    if (!response) return;
    const saved = await response.json();
    if (saved.id === id && Date.parse(saved.expiresAt) > Date.now()) return saved;
    await cache.delete(endpoint);
    if (saved.id === id && Date.parse(saved.expiresAt) <= Date.now()) return "expired";
  });
}

async function remember(data) {
  return storage(async (cache) => {
    await cache.put(endpoint, Response.json(data));
    // Retain a small collection. Remove expired copies on the next online visit.
    const keys = await cache.keys();
    for (const [i, key] of keys.entries()) {
      const response = await cache.match(key);
      if (i < keys.length - 12 || (response && Date.parse((await response.json()).expiresAt) <= Date.now()))
        await cache.delete(key);
    }
  });
}

async function load(hasCopy) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let backoff = 700;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), hasCopy ? 1800 : 6500);
    try {
      const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
      if (response.ok) return await response.json();
      if (response.status === 410) return "gone";
      // A negative KV cache entry can briefly hide a newly replicated guide.
      if (hasCopy || ![404, 503].includes(response.status)) break;
      if (response.status === 404) {
        if (attempt) return "missing";
        message("正在同步旅行指南", "刚发布的指南可能需要一点时间，稍后会自动重试。", false);
      }
      const retry = Number(response.headers.get("Retry-After"));
      if (retry > 5) break;
      if (retry > 0) backoff = retry * 1000;
    } catch {
      if (hasCopy || !navigator.onLine) break;
    } finally {
      clearTimeout(timeout);
    }
    if (!attempt) await delay(backoff);
  }
  return null;
}

async function openGuide() {
  if (!id) return message("旅行指南", "请打开 Trip Guide 提供的完整分享链接，查看行程与地点。", false);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  const copy = await cachedTrip();
  const saved = copy === "expired" ? null : copy;
  const fresh = await load(!!saved);
  const expired = copy === "expired" && (!fresh || fresh === "missing");
  if (fresh === "gone" || expired) {
    await storage((cache) => cache.delete(endpoint));
    try {
      localStorage.removeItem("trip-guide:day:" + id);
    } catch {}
    if (expired) return message("这份指南已过期", "请联系分享者，使用本地方案重新发布。", false);
    return message("这份指南已失效", "链接已过期或被删除。请联系分享者获取新链接。", false);
  }
  if (fresh === "missing")
    return message("暂时找不到这份指南", "请确认链接是否完整或已过期。刚发布的指南可能还在同步。");
  // A read from another location can still return a previous KV version.
  const useSaved = saved && (!fresh || Date.parse(saved.updatedAt) > Date.parse(fresh.updatedAt));
  const data = useSaved ? saved : fresh;
  if (!data) return message("无法连接到指南", "这台设备还没有可用的离线副本，请检查网络后重试。");
  if (data.id !== id || data.schemaVersion !== 3 || !data.guide) throw new Error("Invalid guide");
  if (!(Date.parse(data.expiresAt) > Date.now())) {
    await storage((cache) => cache.delete(endpoint));
    return message("这份指南已过期", "请联系分享者，使用本地方案重新发布。", false);
  }
  const { guide, ...metadata } = data;
  document.querySelector("#guide").textContent = JSON.stringify(guide);
  startReader({ ...metadata, offline: !!useSaved });
  if (!useSaved) void remember(data);

  // The local street extract is much larger than the reader. Fetch only for
  // guides with a relevant WGS84 point, after the itinerary is already usable.
  if (
    guide.places.some(({ point }) => {
      const p = point?.coordinates.WGS84;
      return p && Math.abs(p.lon - 120.623) < 0.04 && Math.abs(p.lat - 31.32) < 0.025;
    })
  ) {
    fetch("/suzhou.json", { priority: "low" })
      .then((response) => response.json())
      .then(setBasemap)
      .catch(() => {});
  }
}

openGuide().catch(() => message("无法打开这份指南", "内容不完整或版本不兼容，请重新加载或联系分享者。"));
