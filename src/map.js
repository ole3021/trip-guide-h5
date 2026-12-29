import styles from "./map.css" with { type: "text" };

let suzhou;
export function setBasemap(tile) {
  suzhou = tile;
}

const icons = {
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  reset:
    "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  close: "M6 6l12 12M6 18L18 6",
  paper: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15",
};
const icon = (key, size = 20) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${size > 30 ? 1.15 : 1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key]}"/></svg>`;
const radians = Math.PI / 180;
const mercator = (lat) => Math.asinh(Math.tan(lat * radians));
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const overlap = (a, b, pad = 5) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
const shortNames = new Map([
  ["苏州博物馆本馆", "苏博本馆"],
  ["中国苏州评弹博物馆", "评弹馆"],
]);

function collect(guide, group, selected) {
  const locations = new Map();
  const byId = (list) => new Map(list.map((value) => [value.id, value]));
  const stops = byId(guide.arrangements),
    activities = byId(guide.activities),
    places = byId(guide.places);
  const position = new Map(selected.map((id, i) => [id, i + 1]));
  let missing = 0,
    hasLocation = false;
  for (const id of group.pool) {
    const stop = stops.get(id),
      activity = activities.get(stop.activityId);
    const place = places.get(activity.placeId);
    if (place) hasLocation = true;
    if (!place?.point) {
      ++missing;
      continue;
    }
    if (!locations.has(place.id)) {
      const label = shortNames.get(place.point.landmark) ?? place.point.landmark;
      locations.set(place.id, {
        place,
        label,
        unordered: group.unordered,
        order: [],
        pending: [],
        other: 0,
        pendingOther: 0,
      });
    }
    const pin = locations.get(place.id);
    const order = position.get(id);
    if (order === undefined) {
      pin.other++;
      if (stop.pending) pin.pendingOther++;
    } else {
      pin.order.push(order);
      if (stop.pending) pin.pending.push(order);
    }
  }
  const pins = [...locations.values()];
  for (const p of pins) {
    p.order.sort((a, b) => a - b);
    p.pending.sort((a, b) => a - b);
  }
  pins.sort((a, b) => (a.order[0] ?? Infinity) - (b.order[0] ?? Infinity));
  // Use one shared coordinate system where possible. Never mix two systems on the same plane.
  const layers = ["WGS84", "GCJ02"].map((system) => ({
    system,
    pins: pins.flatMap((p) => {
      const source = p.place.point.coordinates[system];
      return source ? [{ ...p, source }] : [];
    }),
  }));
  const common = layers.find((layer) => layer.pins.length === pins.length);
  return { layers: common ? [common] : layers, missing, hasLocation };
}

function project({ system, pins }) {
  if (suzhou && system === "WGS84") {
    const { cx, cy, w, h, unit } = suzhou;
    const r = (6378137 * Math.cos(cy * radians)) / unit;
    for (const p of pins) {
      p.u = w / 2 + r * radians * (p.source.lon - cx);
      p.v = h / 2 + r * (mercator(cy) - mercator(p.source.lat));
    }
    if (pins.every((p) => p.u >= 0 && p.u <= w && p.v >= 0 && p.v <= h)) return suzhou;
  }
  // Split the longitude axis at its largest empty interval so nearby points
  // across the date line stay adjacent in the overview.
  const lons = pins.map((p) => p.source.lon).sort((a, b) => a - b);
  let start = lons[0],
    gap = start + 360 - lons.at(-1);
  for (let i = 1; i < lons.length; i++) {
    const delta = lons[i] - lons[i - 1];
    if (delta > gap) {
      gap = delta;
      start = lons[i];
    }
  }
  const lats = pins.map((p) => p.source.lat);
  const center = (Math.min(...lats) + Math.max(...lats)) / 2;
  const meters = 6378137 * radians;
  for (const p of pins) {
    const { lon, lat } = p.source;
    p.u = (lon - start + (lon < start ? 360 : 0)) * meters * Math.cos(center * radians);
    p.v = (center - lat) * meters;
  }
  return null;
}

function bounds(pins) {
  const u = pins.map((p) => p.u),
    v = pins.map((p) => p.v);
  return [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)];
}

let paths;
function backdrop(ctx, tile, width, height, x, y, z, mini = false) {
  if (!tile) {
    ctx.fillStyle = "#eef1e7";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#bbcfc4";
    const interval = 10 ** Math.floor(Math.log10(90 / z)) * z;
    const step = interval < 26 ? interval * 3 : interval;
    for (let a = x % step; a < width; a += step) {
      for (let b = y % step; b < height; b += step) ctx.fillRect(a, b, 2, 2);
    }
    return;
  }
  paths ??= Object.fromEntries(Object.entries(tile.paths).map(([key, path]) => [key, new Path2D(path)]));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(z, z);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.fillStyle = mini ? "#ece9dc" : "#f2efe6";
  ctx.fillRect(0, 0, tile.w, tile.h);
  const fill = (name, color) => {
    ctx.fillStyle = color;
    ctx.fill(paths[name]);
  };
  const stroke = (name, color, weight) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = weight / z;
    ctx.stroke(paths[name]);
  };
  const k = mini ? 1.5 : clamp(Math.sqrt(z / tile.unit / 0.17), 0.85, 2.5);
  fill("gardens", mini ? "#ccdec5" : "#c3dcbc");
  fill("buildings", "#e4e1d5");
  fill("water", "#99cdd1");
  stroke("river", "#89c4ce", 2.8 * k);
  stroke("lane", "#fffdf6", 1.35 * k);
  if (!mini) stroke("main", "#e0cfa9", 7 * k);
  stroke("road", "#fffef9", 3.4 * k);
  stroke("main", "#fffef8", 5.2 * k);
  ctx.restore();
}

function marker(p, onPlace) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "pin";
  b.dataset.kind = p.order.length ? "selected" : "option";
  b.dataset.place = p.place.id;
  const title = document.createElement("span");
  title.textContent = p.label;
  if (p.order.length) {
    const numbers = document.createElement("i");
    const badges = p.unordered ? ["✓"] : p.order.length > 2 ? [p.order[0], "+"] : p.order;
    for (const n of badges) {
      const badge = document.createElement("b");
      badge.textContent = n;
      numbers.appendChild(badge);
    }
    b.appendChild(numbers);
  }
  b.append(title);
  if (p.other) {
    const note = document.createElement("small");
    note.textContent = p.other > 1 ? `${p.other} 个候选` : "候选";
    if (p.order.length) note.textContent = `另${p.other}项`;
    b.appendChild(note);
  }
  const chosen =
    p.unordered && p.order.length ? "，已选" : p.order.length ? `，已选第 ${p.order.join("、")} 项` : "";
  let label = p.place.name + chosen;
  if (p.pending.length)
    label += p.unordered ? `，已选中有 ${p.pending.length} 项待核实` : `，第 ${p.pending.join("、")} 项待核实`;
  if (p.other) label += `，${p.other} 项候选`;
  if (p.pendingOther) label += `，${p.pendingOther} 项候选待核实`;
  if (p.pending.length || (!p.order.length && p.pendingOther)) {
    const warning = document.createElement("small");
    warning.className = "pending";
    warning.textContent = "待核实";
    b.appendChild(warning);
  }
  b.setAttribute("aria-label", label);
  b.title = b.getAttribute("aria-label");
  b.addEventListener("click", () => onPlace(p.place.id));
  return b;
}

function sources(panel, pins, tile) {
  const trigger = panel.querySelector(".credit");
  const drawer = panel.querySelector(".sources");
  if (tile) {
    const download = drawer.querySelector("[download]");
    download.addEventListener("click", () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(tile)], { type: "application/json" }));
      download.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  for (const { place, source } of pins) {
    const row = document.createElement("p");
    const anchor = document.createElement("a");
    anchor.textContent = place.point.landmark;
    if (/^https?:\/\//.test(source.url)) {
      anchor.href = source.url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
    row.append(anchor, ` · ${source.attribution} · ${source.license}`);
    const licenseUrl =
      source.license === "CC BY-SA 4.0"
        ? "https://creativecommons.org/licenses/by-sa/4.0/"
        : /^ODbL[ -]1\.0$/i.test(source.license)
          ? "https://opendatacommons.org/licenses/odbl/1-0/"
          : null;
    if (licenseUrl) {
      const license = document.createElement("a");
      license.href = licenseUrl;
      license.target = "_blank";
      license.rel = "noopener noreferrer";
      license.textContent = "许可";
      row.append(" ", license);
    }
    if (source.derived) row.append(` · 由 ${source.derived.from} 转换（${source.derived.method}）`);
    drawer.appendChild(row);
  }
  const close = drawer.querySelector("button");
  const content = panel.querySelector(".content");
  function toggle(open) {
    drawer.hidden = !open;
    content.inert = open;
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      drawer.scrollTop = 0;
      close.focus({ preventScroll: true });
    } else trigger.focus({ preventScroll: true });
  }
  close.onclick = () => toggle(false);
  trigger.onclick = () => toggle(true);
  drawer.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      toggle(false);
    }
  });
}

export function mount(el, { guide, groupIndex, rows, onPlace, focusId }) {
  const group = guide.groups[groupIndex];
  const { layers, missing, hasLocation } = collect(guide, group, rows[groupIndex] ?? group.selected);
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  el.replaceChildren(host);
  const style = document.createElement("style");
  style.textContent = styles;
  root.appendChild(style);
  if (!layers[0].pins.length) {
    const none = document.createElement("div");
    none.className = "empty";
    none.innerHTML =
      icon("paper", 38) +
      `<div><strong>${hasLocation ? "这里还没有可靠点位" : "这里没有固定地点"}</strong>${hasLocation ? "可在下方清单查看各项的位置说明。" : "可在下方清单查看玩法和参与条件。"}</div>`;
    root.appendChild(none);
    return () => host.remove();
  }
  const panel = document.createElement("div");
  panel.className = "panel";
  root.appendChild(panel);
  let dispose;
  function show(layer) {
    dispose?.();
    const other = layers.find((l) => l !== layer);
    dispose = display(panel, layer, {
      missing,
      focusId,
      other,
      onPlace: (id) => {
        if (focusId) focusId = id;
        onPlace(id);
      },
    });
    if (other) {
      const swap = panel.querySelector(".swap");
      swap.onclick = () => {
        show(other);
        panel.querySelector(".swap").focus({ preventScroll: true });
      };
    }
  }
  show(layers.find((layer) => layer.pins.some((p) => p.place.id === focusId)) ?? layers[0]);
  return () => {
    dispose();
    host.remove();
  };
}

function display(panel, layer, { missing, focusId, other, onPlace }) {
  const { pins, system } = layer;
  const tile = project(layer);
  const notice = tile ? "仅标示地点所在区域" : "位置示意 · 上北下南";
  const osm = tile || pins.some((p) => p.source.attribution.includes("OpenStreetMap"));
  panel.innerHTML = `
    <div class="content" style="width:100%;height:100%">
      <canvas tabindex="0" aria-label="离线地图，可用方向键平移，加减键缩放，Home 键归位"></canvas>
      <div class="flag">${notice}${missing ? ` · ${missing} 项无坐标` : ""}<button hidden type="button" class="swap"></button></div>
      <div class="scale"></div>
      <div class="tools">
        <button type="button" aria-label="放大地图">${icon("plus")}</button>
        <button type="button" aria-label="缩小地图">${icon("minus")}</button>
        <button type="button" aria-label="地图归位">${icon("reset")}</button>
      </div>
      <button type="button" class="credit" aria-expanded="false" aria-label="查看地图来源">${osm ? "© OpenStreetMap · " : ""}<span>来源</span></button>
    </div>
    <section hidden class="sources" aria-label="地图来源">
      <header><strong>地图来源</strong><button type="button" aria-label="关闭地图来源">${icon("close")}</button></header>
      <p>点位采用 ${system} 坐标，仅标示地标所在区域。实际入口请按活动中的位置说明查找。</p>
      ${
        tile
          ? `<p>底图取自 <a href="${tile.source}" target="_blank" rel="noopener noreferrer">${tile.attribution}</a>，按 <a href="${tile.licenseUrl}" target="_blank" rel="noopener noreferrer">${tile.license}</a> 使用。${tile.date.slice(0, 10)} 的道路、水系和绿地已裁切简化。<a href="#" download="suzhou.json">下载底图数据</a></p>`
          : "<p>此处无街道底图，仅示意地点之间的相对位置。</p>"
      }
    </section>`;
  const canvas = panel.querySelector("canvas"),
    ctx = canvas.getContext("2d");
  const [plus, minus, reset] = panel.querySelectorAll(".tools button");
  const ruler = panel.querySelector(".scale");
  const controls = [...panel.querySelectorAll(".flag,.tools,.credit,.scale")];
  const flag = panel.querySelector(".flag");
  const overflow = document.createElement("div");
  overflow.className = "overflow";
  panel.after(overflow);
  if (other) {
    const swap = flag.querySelector(".swap");
    swap.hidden = false;
    swap.textContent = `${system} · 换看 ${other.system}（${other.pins.length} 处）`;
  }
  for (const p of pins) {
    p.btn = marker(p, onPlace);
    if (focusId) p.btn.setAttribute("aria-pressed", String(p.place.id === focusId));
    canvas.parentElement.insertBefore(p.btn, flag);
  }
  sources(panel, pins, tile);
  const rank = { gardens: 3, river: 2, main: 1, road: 0 };
  const labels = tile ? tile.labels.slice().sort((a, b) => rank[b[4]] - rank[a[4]] || b[5] - a[5]) : [];
  let width = 0,
    height = 0,
    z,
    x,
    y,
    fit,
    min,
    max,
    ratio,
    frame;
  const [u0, u1, v0, v1] = bounds(pins);
  function home() {
    z = fit;
    x = width / 2 - 13 - (z * (u0 + u1)) / 2;
    y = height / 2 + (other ? 14 : 0) - (z * (v0 + v1)) / 2;
    render();
  }
  function resize() {
    if (
      !panel.clientWidth ||
      !panel.clientHeight ||
      (panel.clientWidth === width && panel.clientHeight === height)
    )
      return;
    width = panel.clientWidth;
    height = panel.clientHeight;
    ratio = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const freeWidth = Math.max(1, width - 112);
    const freeHeight = Math.max(1, height - (other ? 160 : 150));
    fit = Math.min(freeWidth / Math.max(1, u1 - u0), freeHeight / Math.max(1, v1 - v0), 1);
    min = fit * 0.55;
    max = Math.max(1, fit * 5);
    home();
  }
  function typeset(used) {
    const done = new Set();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#fbf9f0eb";
    ctx.font = '500 11px -apple-system,"PingFang SC",sans-serif';
    for (const [name, u, v, angle, kind, len] of labels) {
      const cx = u * z + x,
        cy = v * z + y;
      if (done.has(name) || cx < 18 || cy < 12 || cx > width - 18 || cy > height - 12) continue;
      if (kind !== "gardens" && len * z < name.length * 13) continue;
      const a = kind === "gardens" ? 0 : angle * radians;
      const rw = name.length * 11 + 5,
        rh = 15;
      const w = Math.abs(Math.cos(a) * rw) + Math.abs(Math.sin(a) * rh);
      const h = Math.abs(Math.sin(a) * rw) + Math.abs(Math.cos(a) * rh);
      const rect = { x: cx - w / 2, y: cy - h / 2, w, h };
      if (
        rect.x < 4 ||
        rect.y < 4 ||
        rect.x + w > width - 4 ||
        rect.y + h > height - 4 ||
        used.some((r) => overlap(r, rect, 12))
      )
        continue;
      used.push(rect);
      done.add(name);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.fillStyle = kind === "river" ? "#367e8f" : kind === "gardens" ? "#577655" : "#797b6d";
      ctx.strokeText(name, 0, 0);
      ctx.fillText(name, 0, 0);
      ctx.restore();
    }
  }

  function layout(visible, occupied) {
    const up = [0, -1],
      down = [0, 1],
      right = [1, 0],
      left = [-1, 0];
    for (const p of visible) {
      const w = p.btn.offsetWidth,
        h = p.btn.offsetHeight;
      let best,
        bestScore = Infinity;
      const dirs = [left, right, up, down, [-1, -0.75], [1, 0.75], [-1, 0.75], [1, -0.75]];
      for (const radius of [21, 47, 77])
        for (const [index, [dx, dy]] of dirs.entries()) {
          const lx = p.x + dx * (w / 2 + radius) - w / 2;
          const ly = p.y + dy * (h / 2 + radius) - h / 2;
          const rect = { x: clamp(lx, 7, width - w - 7), y: clamp(ly, 7, height - h - 7), w, h };
          const hits = occupied.some((r) => overlap(r, rect, 7));
          if (hits) continue;
          const midpoint = { x: (rect.x + w / 2 + p.x) / 2, y: (rect.y + h / 2 + p.y) / 2, w: 1, h: 1 };
          const crossing = occupied.some((r) => overlap(r, midpoint, 0));
          const score =
            Math.abs(rect.x - lx) + Math.abs(rect.y - ly) + radius + index * 1.6 + (crossing ? 200 : 0);
          if (score < bestScore) {
            bestScore = score;
            best = rect;
          }
        }
      // A pan may leave both neighbouring labels crowded against one screen edge.
      if (!best) {
        for (const pad of [7, 3]) {
          for (let x = 7; x + w <= width - 7; x += 8)
            for (let y = 7; y + h <= height - 7; y += 8) {
              const rect = { x, y, w, h };
              if (occupied.some((r) => overlap(r, rect, pad - 0.1))) continue;
              const distance = Math.hypot(p.x - x - w / 2, p.y - y - h / 2);
              if (distance < bestScore) {
                bestScore = distance;
                best = rect;
              }
            }
          if (best) break;
        }
      }
      p.rect = best;
      if (!best) {
        overflow.append(p.btn);
        continue;
      }
      occupied.push(best);
      p.btn.style.left = best.x + "px";
      p.btn.style.top = best.y + "px";
    }
  }

  function render() {
    if (!width) return;
    x = clamp(x, 20 - u1 * z, width - 20 - u0 * z);
    y = clamp(y, 20 - v1 * z, height - 20 - v0 * z);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    backdrop(ctx, tile, width, height, x, y, z);
    plus.disabled = z >= max;
    minus.disabled = z <= min;
    const base = 10 ** Math.floor(Math.log10(72 / z));
    const m = [5, 2].map((n) => n * base).find((m) => m * z <= 72) ?? base;
    ruler.hidden = !tile && (u1 - u0 > 100000 || v1 - v0 > 100000);
    ruler.style.width = m * z + "px";
    ruler.textContent = m >= 1000 ? m / 1000 + " km" : m + " m";
    while (overflow.firstChild) flag.before(overflow.firstChild);
    const visible = [];
    for (const p of pins) {
      p.x = x + p.u * z;
      p.y = y + p.v * z;
      p.btn.hidden = p.x < 0 || p.y < 0 || p.x > width || p.y > height;
      if (!p.btn.hidden) visible.push(p);
    }
    const occupied = controls.map((el) => ({
      x: el.offsetLeft,
      y: el.offsetTop,
      w: el.offsetWidth,
      h: el.offsetHeight,
    }));
    for (const p of visible) occupied.push({ x: p.x - 5, y: p.y - 5, w: 10, h: 10 });
    const focused = visible.find((p) => p.btn.getAttribute("aria-pressed") === "true");
    if (focused) visible.unshift(...visible.splice(visible.indexOf(focused), 1));
    layout(visible, occupied);
    typeset(occupied);
    for (const p of visible) {
      if (!p.rect) continue;
      const r = p.rect;
      ctx.strokeStyle = p.order.length ? "#28675b" : "#6c785e";
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(r.x + r.w / 2, r.y + r.h / 2);
      ctx.stroke();
    }
    for (const p of visible) {
      const color = p.order.length ? "#086450" : "#6c785e";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = "#fffef9";
      ctx.lineWidth = 2;
      ctx.stroke();
      if (!p.order.length) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.7, 0, Math.PI * 2);
        ctx.fillStyle = "#fffef9";
        ctx.fill();
      }
    }
  }

  function zoom(factor, px = width / 2, py = height / 2) {
    const next = clamp(z * factor, min, max);
    x = px - ((px - x) * next) / z;
    y = py - ((py - y) * next) / z;
    z = next;
  }
  plus.onclick = () => {
    zoom(1.45);
    render();
  };
  minus.onclick = () => {
    zoom(1 / 1.45);
    render();
  };
  reset.onclick = home;
  canvas.addEventListener("keydown", (e) => {
    const actions = {
      ArrowUp: () => (y += 35),
      ArrowDown: () => (y -= 35),
      ArrowLeft: () => (x += 35),
      ArrowRight: () => (x -= 35),
      "+": () => zoom(1.45),
      "=": () => zoom(1.45),
      "-": () => zoom(1 / 1.45),
      Home: home,
    };
    if (!Object.hasOwn(actions, e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.stopPropagation();
    e.preventDefault();
    actions[e.key]();
    render();
  });

  const contacts = new Map();
  const point = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  function gesture() {
    const [a, b] = contacts.values();
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : a;
  }
  let tap = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || contacts.size === 2) return;
    contacts.set(e.pointerId, point(e));
    tap = contacts.size === 1 ? point(e) : null;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!contacts.has(e.pointerId)) return;
    const before = gesture();
    contacts.set(e.pointerId, point(e));
    const after = gesture();
    if (tap && Math.hypot(after.x - tap.x, after.y - tap.y) < 4) return;
    tap = null;
    if (before.d && after.d) zoom(after.d / before.d, before.x, before.y);
    x += after.x - before.x;
    y += after.y - before.y;
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        render();
      });
  });
  function release(e) {
    if (!contacts.delete(e.pointerId)) return;
    if (tap && e.type === "pointerup") {
      const pos = point(e);
      const dist = (p) => Math.hypot(p.x - pos.x, p.y - pos.y);
      const hit = pins.filter((p) => dist(p) < 15).sort((a, b) => dist(a) - dist(b))[0];
      if (hit) onPlace(hit.place.id);
    }
    tap = null;
  }
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"])
    canvas.addEventListener(name, release);
  const observer = new ResizeObserver(resize);
  observer.observe(panel);
  resize();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    overflow.remove();
  };
}
export function thumbnail(canvas, guide, i, selected) {
  const { layers } = collect(guide, { ...guide.groups[i], pool: selected }, selected);
  const { pins, system } = layers[0];
  const ctx = canvas.getContext("2d");
  const w = canvas.width,
    h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!pins.length) return { count: 0, osm: false };
  const tile = project(layers[0]);
  const [x0, x1, y0, y1] = bounds(pins);
  const z = Math.min(0.7, Math.max(1, w - 136) / (x1 - x0 || 1), Math.max(1, h - 96) / (y1 - y0 || 1));
  const x = w / 2 - ((x0 + x1) * z) / 2,
    y = h / 2 - ((y0 + y1) * z) / 2;
  ctx.fillStyle = "#ece9dc";
  ctx.fillRect(0, 0, w, h);
  backdrop(ctx, tile, w, h, x, y, z, true);
  const marks = pins.map((p) => ({ x: x + p.u * z, y: y + p.v * z, label: p.label }));
  const boxes = marks.map((p) => ({ x: p.x - 14, y: p.y - 14, w: 28, h: 28 }));
  ctx.font = '600 26px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const p of marks) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
    ctx.fillStyle = "#125e50";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 4;
    ctx.stroke();
    const width = ctx.measureText(p.label).width,
      height = 32;
    const dx = p.x < w / 2 ? [23, -23 - width] : [-23 - width, 23];
    const candidates = dx.map((left) => [p.x + left, p.y - 16]);
    const centered = clamp(p.x - width / 2, 12, w - 12 - width);
    candidates.push([centered, p.y - 58], [centered, p.y + 26]);
    const box = candidates
      .map(([a, b]) => ({ x: a, y: b, w: width, h: height }))
      .find(
        (c) =>
          c.x > 10 &&
          c.y > 8 &&
          c.x + c.w < w - 10 &&
          c.y + c.h < h - 8 &&
          !boxes.some((b) => overlap(c, b, 4)),
      );
    if (!box) continue;
    boxes.push(box);
    ctx.strokeStyle = "#fffef8";
    ctx.lineWidth = 8;
    ctx.strokeText(p.label, box.x, box.y + 16);
    ctx.fillStyle = "#18493f";
    ctx.fillText(p.label, box.x, box.y + 16);
  }
  return { count: pins.length, osm: !!tile, system, mixed: layers.length > 1 };
}
