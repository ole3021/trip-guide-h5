import qrcode from "qrcode-generator";
import { link } from "./share.js";

// Share the permanent address unless a recipient needs a versioned selection.
// A stale selection can then be reported without invalidating the base URL.
export function publicLink(guide, rows, base) {
  return guide.groups.every(({ selected }, i) => JSON.stringify(rows[i]) === JSON.stringify(selected))
    ? base
    : link(guide, rows, base);
}

export function qrCode(url) {
  // A very large selection can exceed QR capacity. Keep the full copy/link
  // available and don't silently hand out an incomplete itinerary.
  if (url.length > 2048) return "";
  const code = qrcode(0, "M");
  code.addData(url);
  code.make();
  return code.createSvgTag({ scalable: true, title: "旅行指南二维码" });
}

// Guide coordinates describe a landmark area, never a guaranteed entrance.
// Honor the provider's coordinate system even when both are available.
export function mapLink(point) {
  if (!point) return;
  const { GCJ02, WGS84 } = point.coordinates;
  if (point.preferredSystem === "GCJ02") {
    const { lon, lat } = GCJ02 || WGS84;
    const params = new URLSearchParams({
      position: lon + "," + lat,
      coordinate: GCJ02 ? "gaode" : "wgs84",
      callnative: "1",
      src: "TripGuide",
    });
    return { name: "高德地图", url: "https://uri.amap.com/marker?" + params };
  }
  if (WGS84) {
    const params = new URLSearchParams({ api: "1", query: WGS84.lat + "," + WGS84.lon });
    return { name: "Google 地图", url: "https://www.google.com/maps/search/?" + params };
  }
}

// v3 has no dedicated telephone field. Only allow a clearly labelled public
// service line as an entire, source-backed standing fact. Never scrape notes,
// personal numbers, historical announcements, arbitrary digits or extensions.
export function publicPhone(fact) {
  if (fact.kind !== "standing" || !fact.sourceId) return;
  const pattern =
    /^(?:场馆电话|景区电话|酒店前台(?:电话)?|前台电话|咨询电话|客服电话|服务热线)[：: ]+(0[1-9]\d{1,2}[- ]?\d{7,8}|400[- ]?\d{3}[- ]?\d{4})[。.]?$/;
  return pattern.exec(fact.claim)?.[1];
}

export function matcher(query) {
  const compact = (s) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  const term = compact(query);
  const stay = /^(酒店|住宿)$/.test(term);
  const meal = /^(餐饮|餐厅)$/.test(term);
  return (...fields) => {
    const value = compact(fields.join(" "));
    if (value.includes(term)) return true;
    if (stay) return /住处|住宿|住在|酒店|宾馆|旅馆|民宿|客栈|订房|入住|hotel|hostel/.test(value);
    if (meal) return /餐|美食|小吃|品茶|茶馆|咖啡|restaurant|café/.test(value);
    return false;
  };
}
