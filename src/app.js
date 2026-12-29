import { guideSchema } from "./reader.js";
import * as share from "./share.js";
import { publicLink } from "./reader-tools.js";
import * as TripMap from "./map.js";
import { presentation } from "./presentation.js";
import { views, esc, ico, button, ib, same } from "./views.js";
const $ = (s) => document.querySelector(s);
const page = $("#page"),
  dialog = $("#overlay"),
  notice = $("#toast");
const clone = (rows) => rows.map((g) => g.slice());

const reduced = matchMedia("(prefers-reduced-motion: reduce)");

const onDisk = location.protocol === "file:";
let guide, model, row, activity, places, originalRows, shareBase, online;
let allRows,
  openedRows,
  received,
  index = 0,
  view = "list",
  editing = false;
let stack = [],
  undoList = [],
  mapDispose,
  notifyTimer,
  motionID = 0,
  lastFocus;
const active = () => allRows[index];
const canCompare = (k) => guide.groups[index].pool.some((x) => k !== x);
const screen = () =>
  views(guide, model, {
    index,
    allRows,
    originalRows,
    openedRows,
    received,
    editing,
    view,
    sheet: current(),
    canUndo: undoList.length > 0,
    onDisk,
    online,
    shareBase,
  });
const current = () => stack.at(-1);

function savedDay() {
  if (!online) return -1;
  try {
    const id = localStorage.getItem("trip-guide:day:" + online.id);
    return guide.groups.findIndex((group) => group.id === id);
  } catch {
    return -1;
  }
}
function rememberDay() {
  if (!online) return;
  try {
    localStorage.setItem("trip-guide:day:" + online.id, guide.groups[index].id);
  } catch {
    // Reading still works when persistence is unavailable.
  }
}

function readEntry() {
  let rows, error;
  try {
    rows = share.parse(guide, location.href);
    const snapshot = JSON.parse($("#snapshot").textContent);
    if (!rows && snapshot) {
      if (snapshot.version !== guide.version) throw new Error("这份文件里的分享版本与指南不一致。");
      rows = share.decode(guide, snapshot.code);
    }
  } catch (e) {
    error = e.message;
  }
  closePanel(false);
  if (error && allRows) {
    open("error", { message: error });
    return;
  }
  received = !!rows;
  openedRows = clone(rows || originalRows);
  allRows = clone(openedRows);
  undoList = [];
  view = "list";
  editing = false;
  const first = openedRows.findIndex((ids, i) => !same(ids, originalRows[i]));
  const resume = savedDay();
  index = first >= 0 ? first : resume >= 0 ? resume : guide.example && guide.groups.length > 1 ? 1 : 0;

  document.title = guide.title + " · 旅行指南";
  render("view");
  if (error) open("error", { message: error });
}
function showToast(message, undo = false) {
  clearTimeout(notifyTimer);
  notice.hidden = false;
  notice.innerHTML =
    ico("check") + "<span>" + esc(message) + "</span>" + (undo ? button("undo", "撤销", "undolink") : "");
  if (!reduced.matches)
    notice.animate(
      [
        { transform: "translate(-50%,12px)", opacity: 0 },
        { transform: "translate(-50%,0)", opacity: 1 },
      ],
      { duration: 200, easing: "ease-out" },
    );
  notifyTimer = setTimeout(() => (notice.hidden = true), undo ? 4700 : 2600);
}
function motion(el, type, sign = 1) {
  if (!el || reduced.matches) return;
  const opts = { duration: type === "panel" ? 270 : 215, easing: "cubic-bezier(.22,.8,.24,1)" };
  const x = type === "view" || type === "panel" ? 0 : sign * (type === "day" ? 23 : 11),
    y = type === "panel" ? 44 : type === "view" ? 8 : 0;
  el.animate(
    [
      { opacity: 0.25, transform: "translate(" + x + "px," + y + "px)" },
      { opacity: 1, transform: "none" },
    ],
    opts,
  );
}
function setDay(n, detail) {
  const dir = Math.sign(n - index);
  notice.hidden = true;
  index = n;
  rememberDay();
  editing = false;
  if (detail) {
    // Keep the previous search page on the sheet stack for Back.
    view = "list";
    readingY = 0;
  } else closePanel(false);
  render("day", dir);
  window.scrollTo({ top: 0, behavior: "instant" });
  if (detail) open("detail", { id: detail });
}
function edit(mutator, message, focusId = null) {
  const old = clone(allRows),
    was = index,
    beforeReceived = received,
    beforeOpen = openedRows;
  const rects = positions();
  mutator();
  share.encode(guide, allRows);
  if (!same(old, allRows)) {
    undoList.push({ rows: old, day: was, received: beforeReceived, openedRows: beforeOpen });
    if (undoList.length > 50) undoList.shift();
  }
  if (!active().length) editing = false;
  closePanel(false);
  render();
  animateRows(rects);
  if (focusId)
    document
      .querySelector('[data-row="' + focusId + '"]')
      ?.querySelector("[data-action]")
      ?.focus({ preventScroll: true });
  if (message) showToast(message, !same(old, allRows));
}
function undo() {
  if (!undoList.length) return;
  const u = undoList.pop();
  const rects = positions();
  allRows = clone(u.rows);
  openedRows = u.openedRows;
  received = u.received;
  index = u.day;
  rememberDay();
  editing = editing && !!active().length;
  closePanel(false);
  render();
  animateRows(rects);
  showToast("已撤销上一步");
}
const positions = () =>
  Object.fromEntries(
    [...page.querySelectorAll("[data-row]")].map((el) => [el.dataset.row, el.getBoundingClientRect().top]),
  );
function animateRows(before) {
  if (reduced.matches) return;
  for (const card of page.querySelectorAll("[data-row]")) {
    const old = before[card.dataset.row],
      delta = old - card.getBoundingClientRect().top;
    if (old === undefined)
      card.animate(
        [
          { opacity: 0, transform: "translateY(10px)", backgroundColor: "#d8efe5" },
          { opacity: 1, transform: "none", backgroundColor: "transparent" },
        ],
        { duration: 340, easing: "ease-out" },
      );
    else if (delta)
      card.animate([{ transform: "translateY(" + delta + "px)" }, { transform: "none" }], {
        duration: 245,
        easing: "cubic-bezier(.2,.72,.32,1)",
      });
  }
}

function render(anim = "", sign = 1) {
  if (typeof mapDispose === "function") {
    mapDispose();
    mapDispose = null;
  }
  const restore = document.activeElement?.dataset?.action;
  page.innerHTML = screen().journal();
  if (view === "map")
    mapDispose = TripMap.mount($("#street"), {
      guide,
      groupIndex: index,
      rows: allRows,
      onPlace: (id) => open("place", { id }),
    });

  const selectedDay = $(".datebtn[aria-pressed=true]");
  if (selectedDay) {
    const bar = selectedDay.parentElement,
      rect = selectedDay.getBoundingClientRect(),
      bounds = bar.getBoundingClientRect();
    if (rect.right > bounds.right) bar.scrollLeft += rect.right - bounds.right;
    if (rect.left < bounds.left) bar.scrollLeft += rect.left - bounds.left;
    if (rect.bottom > bounds.bottom) bar.scrollTop += rect.bottom - bounds.bottom;
    if (rect.top < bounds.top) bar.scrollTop += rect.top - bounds.top;
  }
  if ($("#mini")) {
    const stats = TripMap.thumbnail($("#mini"), guide, index, active());
    const attribution = $(".miniplace>a");
    if (!stats.osm) attribution.replaceWith("位置示意 · 无街道底图");
    if (stats.mixed) $(".miniplace").append("缩略图仅显示国际坐标");
  }
  if (anim) motion($("#reading"), anim, sign);
  if (restore && /^[\w:-]+$/.test(restore))
    page.querySelector('[data-action="' + restore + '"]')?.focus({ preventScroll: true });
}

let unmountSheetMap;
function releaseSheetMap() {
  unmountSheetMap?.();
  unmountSheetMap = null;
}
function previewLocation(id) {
  const host = $("#spot-map"),
    label = $("#spot-location");
  const select = (placeId) => {
    const where = places[placeId];
    label.textContent = where.name + " · " + where.location;
    $("#spot-actions").innerHTML = screen().placeActions(where);
    const shadow = host.firstElementChild.shadowRoot;
    for (const pin of shadow.querySelectorAll("[data-place]")) {
      pin.setAttribute("aria-pressed", String(pin.dataset.place === placeId));
    }
  };
  unmountSheetMap = TripMap.mount(host, {
    guide,
    focusId: id,
    groupIndex: index,
    rows: allRows,
    onPlace: select,
  });

  select(id);
}
function savePanel() {
  const s = current(),
    area = dialog.querySelector(".modbody");
  s.scroll = area.scrollTop;
  s.expanded = [...area.querySelectorAll("details")].map((d) => d.open);
  s.focus = document.activeElement?.dataset.action;
}
function renderPanel(anim = 1) {
  releaseSheetMap();
  const s = current(),
    [title, body, foot = ""] = screen().contentFor(s);
  dialog.dataset.kind = s.kind;
  dialog.classList.toggle("compare", s.kind === "choices" || s.kind === "pool");
  dialog.classList.toggle("hascycle", !!s.cycle?.length);
  dialog.innerHTML =
    '<div class="modal"><div class="pull"></div><div class="modhead">' +
    (stack.length > 1 ? ib("back", "chevron-left", "返回") : "<span></span>") +
    '<h2 id="section-title">' +
    esc(title) +
    "</h2>" +
    ib("close", "x", "关闭") +
    '</div><div class="modbody">' +
    body +
    "</div>" +
    foot +
    "</div>";
  if (s.kind === "import" && s.code) $("#code").value = s.code;

  if (!dialog.open) {
    dialog.showModal();
    document.body.classList.add("freeze");
  }
  if (s.kind === "locate") previewLocation(s.id);
  const area = $(".modbody");
  area.querySelectorAll("details").forEach((el, i) => {
    if (s.expanded?.[i]) {
      el.dataset.restored = "";
      el.open = true;
    }
  });
  if (s.filter && s.filter !== "all")
    dialog
      .querySelector(".chip[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  area.scrollTop = s.scroll || 0;
  if (anim) motion(anim === 2 ? dialog : area, anim === 2 ? "panel" : "sheet", anim);
  const restore = [...dialog.querySelectorAll("button[data-action]")].find(
    (b) => b.dataset.action === s.focus,
  );
  (restore || dialog.querySelector('[data-action="close"]')).focus({ preventScroll: true });
  window.scrollTo(0, readingY);
}
let readingY = 0;
history.scrollRestoration = "manual";
function holdSheet() {
  if (window.self === window.top && !history.state?.sheet)
    history.pushState({ sheet: true }, "", location.href);
}
window.addEventListener("popstate", () => {
  if (stack.length && !history.state?.sheet) {
    back();
    if (stack.length) holdSheet();
  }
});
function open(kind, data = {}) {
  notice.hidden = true;
  if (!stack.length) {
    readingY = window.scrollY;
    holdSheet();
    motionID++;
    lastFocus = document.activeElement?.dataset?.action;
  } else savePanel();
  stack.push({ kind, ...data });
  renderPanel(stack.length === 1 ? 2 : 1);
}
function closePanel(animate = true) {
  if (!dialog.open || !stack.length) return;
  stack.length = 0;
  if (window.self === window.top && history.state?.sheet) history.back();
  const id = ++motionID;
  const done = () => {
    if (motionID !== id) return;
    releaseSheetMap();
    dialog.close();
    dialog.replaceChildren();
    document.body.classList.remove("freeze");
    if (lastFocus && /^[\w:-]+$/.test(lastFocus))
      page.querySelector('[data-action="' + lastFocus + '"]')?.focus({ preventScroll: true });
    window.scrollTo(0, readingY);
  };
  if (!animate || reduced.matches) return done();
  dialog
    .animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "translateY(28px)" },
      ],
      { duration: 145, easing: "ease-in" },
    )
    .finished.then(done, done);
}
function back() {
  if (stack.length > 1) {
    stack.pop();
    renderPanel(-1);
  } else closePanel();
}

function manualCopy(text) {
  const output = $("#copyfeedback");
  if (!output) return;
  output.innerHTML = '<label for="fallback">请手动复制</label><input id="fallback" readonly>';
  const input = $("#fallback");
  input.value = text;
  input.focus();
  input.select();
}
async function clipboard(text, message) {
  const output = $("#copyfeedback");
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.style.position = "absolute";
    helper.style.opacity = "0";
    dialog.append(helper);
    helper.select();
    try {
      ok = document.execCommand("copy");
    } catch {}
    helper.remove();
  }
  if (!output?.isConnected) return;
  if (!ok) return manualCopy(text);
  output.textContent = message;
}

async function shareOnline() {
  const url = publicLink(guide, allRows, shareBase);
  if (navigator.share) {
    try {
      await navigator.share({ title: guide.title, url });
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  await clipboard(url, "系统分享不可用，已复制链接");
}

function exportFile() {
  const doc = document.documentElement.cloneNode(true);
  for (const id of ["page", "overlay", "toast"]) doc.querySelector("#" + id).replaceChildren();
  doc.querySelector("#overlay").removeAttribute("open");
  doc.querySelector("#toast").hidden = true;
  doc.querySelector("body").classList.remove("freeze");
  doc.querySelector("#snapshot").textContent = JSON.stringify({
    version: guide.version,
    code: share.encode(guide, allRows),
  });
  const url = URL.createObjectURL(
    new Blob(["<!doctype html>", doc.outerHTML], { type: "text/html;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "Trip-Guide-" + guide.version.slice(0, 8) + ".html";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$("#file")?.addEventListener("change", async (e) => {
  if (online) return;
  const input = e.target,
    file = input.files[0];
  if (!file) return;
  input.value = "";
  try {
    const result = await fetch("/guides", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: file,
    });
    const data = await result.json();
    if (!result.ok) {
      showToast(data.error);
      return;
    }
    location.assign(data.url);
  } catch {
    showToast("无法打开指南，请检查本机服务。");
  }
});
function move(id, to) {
  const from = active().indexOf(id);
  if (from < 0 || to < 0 || to >= active().length || from === to) return;
  edit(
    () => {
      active().splice(from, 1);
      active().splice(to, 0, id);
    },
    "顺序已调整",
    id,
  );
}
function swapView(next) {
  if (view === next && !editing) return;
  view = next;
  editing = false;
  render("view");
}
function chooseAction(op, id, extra) {
  switch (op) {
    case "close":
      closePanel();
      break;
    case "back":
      back();
      break;
    case "file":
      if (!online) $("#file").click();
      break;

    case "refresh":
      if (same(allRows, openedRows) || confirm("这次调整还没有保存。要放弃调整并重新加载吗？"))
        location.reload();
      break;
    case "top":
      $(".journal [data-action=overview]").focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: reduced.matches ? "instant" : "smooth" });
      break;
    case "find":
      $("#query").value = { all: "", food: "餐饮", stay: "住宿" }[id];
      search($("#query").value);
      break;
    case "jump":
      setDay(Number(id), extra);
      break;
    case "view":
      swapView(id);
      break;
    case "day":
      setDay(Number(id));
      break;

    case "edit":
      closePanel(false);
      view = "list";
      editing = true;
      render("view");
      break;
    case "done":
      editing = false;
      render("view");
      break;
    case "choices":
      open("choices", { from: id });
      break;
    case "filter":
      current().filter = id;
      current().scroll = 0;
      renderPanel(1);
      dialog.querySelector('[data-action="filter:' + id + '"]')?.focus({ preventScroll: true });
      break;
    case "scope":
      open("pool", { from: current().from });
      break;
    case "detail": {
      const cycle = extra
        ? [...dialog.querySelectorAll(".peek")].map((b) => b.dataset.action.split(":")[1])
        : null;
      open("detail", { id, from: extra, cycle, preview: current()?.kind === "pool" });
      break;
    }
    case "next": {
      const sheet = current(),
        ids = sheet.cycle,
        delta = Number(id);
      sheet.id = ids[(ids.indexOf(sheet.id) + delta + ids.length) % ids.length];
      sheet.scroll = 0;
      sheet.expanded = [];
      sheet.focus = "next:" + id;
      renderPanel(delta);
      break;
    }
    case "pending":
      open("pending", { id, from: current().from });
      break;
    case "add": {
      if (active().includes(id)) return;
      if (row(id).pending && current()?.kind !== "pending") return;
      edit(
        () =>
          active().splice(
            extra && active().includes(extra) ? active().indexOf(extra) + 1 : active().length,
            0,
            id,
          ),
        "已加入 · " + activity(id).name,
        id,
      );
      break;
    }
    case "replace": {
      if (!active().includes(id) || active().includes(extra) || row(extra).pending) return;
      edit(
        () => {
          active()[active().indexOf(id)] = extra;
        },
        row(id).booking ? "已替换，实际预约不会取消" : "已换成 · " + activity(extra).name,
        extra,
      );
      break;
    }
    case "remove":
      edit(
        () => (allRows[index] = active().filter((x) => x !== id)),
        row(id).booking ? "已移出，实际预约不会取消" : "已移出，仍可从全部活动找回",
      );
      break;
    case "up":
    case "down":
      move(id, active().indexOf(id) + (op === "up" ? -1 : 1));
      break;
    case "grip":
      break;
    case "undo":
      undo();
      break;
    case "copycode":
      clipboard(share.encode(guide, allRows), "分享码已复制");
      break;
    case "copyname":
      clipboard(places[id].name, "名称已复制");
      break;
    case "copyaddress":
      clipboard(places[id].location, "地址已复制");
      break;
    case "native":
      if (online) shareOnline();
      break;
    case "copyurl":
      if (online) clipboard(publicLink(guide, allRows, shareBase), "已复制链接");
      else clipboard(share.link(guide, allRows, shareBase), "已复制本机链接");
      break;
    case "download":
      if (!online) exportFile();
      break;
    case "applycode": {
      const selected = clone(current().rows);
      const changed = selected.findIndex((a, i) => !same(a, allRows[i]));
      edit(() => {
        received = true;
        openedRows = clone(selected);
        allRows = selected;
      }, "已载入朋友的安排");
      if (changed >= 0 && changed !== index) {
        setDay(changed);
        showToast("已载入朋友的安排", true);
      }
      break;
    }
    case "confirm": {
      edit(() => {
        if (id === "clear") allRows[index] = [];
        if (id === "restore") allRows[index] = originalRows[index].slice();
        if (id === "reset") allRows = clone(originalRows);
        if (id === "revert") allRows = clone(openedRows);
        editing = false;
      }, {
        clear: "已留空，原活动仍可查看",
        restore: "已恢复本组推荐",
        reset: "已恢复原推荐",
        revert: "已回到收到时的安排",
      }[id]);
      break;
    }
    default:
      open(op, { id });
  }
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn || btn.disabled) return;
  if (suppress && btn.closest("[data-row]")) {
    suppress = false;
    return;
  }
  const [op, id = "", extra = ""] = btn.dataset.action.split(":");
  chooseAction(op, id, extra);
});
function search(query) {
  current().query = query;
  $("#matches").innerHTML = screen().results(query);
  $(".modbody").scrollTop = 0;
}
dialog.addEventListener("input", (event) => {
  if (event.target.id === "query") search(event.target.value);
});
dialog.addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.target.id !== "redeem") return;
  const code = $("#code").value;
  try {
    const rows = share.decode(guide, code);
    current().code = code;
    open("importCheck", { rows });
  } catch (error) {
    $("#error").textContent = error.message;
    $("#code").focus();
  }
});
dialog.addEventListener("click", (e) => {
  if (e.target === dialog && pull === undefined) closePanel();
});
dialog.addEventListener("cancel", (e) => {
  e.preventDefault();
  back();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !dialog.open && editing) {
    editing = false;
    render("view");
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !dialog.open && undoList.length) {
    e.preventDefault();
    undo();
  }
});
let pointer,
  suppress = false;
function clearPointer() {
  if (!pointer) return;
  const el = pointer.el;
  el.classList.remove("dragging", "pan");
  el.style.transform = "";
  el.style.opacity = "";
  page
    .querySelectorAll(".target-up,.target-down")
    .forEach((el) => el.classList.remove("target-up", "target-down"));
  pointer = null;
}
page.addEventListener("pointerdown", (e) => {
  if (!e.isPrimary || e.button !== 0 || dialog.open) return;
  const el = e.target.closest("[data-row]");
  const grip = e.target.closest(".grip");
  if (!el || (editing ? !grip : !e.target.closest(".read"))) return;
  suppress = false;
  pointer = {
    x: e.clientX,
    y: e.clientY,
    el,
    id: el.dataset.row,
    pid: e.pointerId,
    drag: !!grip,
    target: active().indexOf(el.dataset.row),
    start: window.scrollY,
  };
  if (grip) {
    el.setPointerCapture(e.pointerId);
    el.classList.add("dragging");
  }
});
page.addEventListener("pointermove", (e) => {
  if (!pointer || pointer.pid !== e.pointerId) return;
  const { x, y, el, drag } = pointer,
    dx = e.clientX - x,
    dy = e.clientY - y;
  if (drag) {
    if (e.clientY > innerHeight - 85) window.scrollBy(0, 9);
    if (e.clientY < 85) window.scrollBy(0, -9);
    el.style.transform = "translateY(" + (dy + window.scrollY - pointer.start) + "px)";
    const at = active().indexOf(pointer.id);
    let next = at;
    [...page.querySelectorAll("[data-row]")].forEach((other, i) => {
      other.classList.remove("target-up", "target-down");
      if (other === el) return;
      const box = other.getBoundingClientRect(),
        mid = box.top + box.height / 2;
      if (i < at && e.clientY < mid) next = Math.min(next, i);
      if (i > at && e.clientY > mid) next = Math.max(next, i);
    });
    if (next !== at)
      page.querySelectorAll("[data-row]")[next]?.classList.add(next < at ? "target-up" : "target-down");
    pointer.target = next;
    return;
  }
  if (!pointer.panning && Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
    clearPointer();
    return;
  }
  if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
    el.setPointerCapture(e.pointerId);
    el.classList.add("pan");
    pointer.panning = true;
    el.style.transform = "translateX(" + Math.max(-52, Math.min(dx * 0.55, 52)) + "px)";
    el.style.opacity = 0.82;
  }
});
page.addEventListener("pointerup", (e) => {
  if (!pointer || e.pointerId !== pointer.pid) return;
  const { drag, id, x, panning, target } = pointer;
  clearPointer();
  if (drag) {
    move(id, target);
    return;
  }
  if (panning) {
    suppress = true;
    setTimeout(() => (suppress = false), 200);
    if (canCompare(id) && Math.abs(e.clientX - x) > 46) {
      open("choices", { from: id });
    }
  }
});
page.addEventListener("pointercancel", clearPointer);
let sweep;
dialog.addEventListener("pointerdown", (e) => {
  if (current()?.cycle?.length > 1 && e.target.closest(".modbody") && !e.target.closest("button,a,summary"))
    sweep = [e.clientX, e.clientY];
});
dialog.addEventListener("pointerup", (e) => {
  if (!sweep) return;
  const dx = e.clientX - sweep[0],
    dy = e.clientY - sweep[1];
  sweep = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.65) chooseAction("next", dx < 0 ? "1" : "-1");
});
dialog.addEventListener("pointercancel", () => (sweep = null));
let pull;
dialog.addEventListener("pointerdown", (e) => {
  if (e.target.closest(".pull,.modhead") && !e.target.closest("button")) {
    pull = e.clientY;
    dialog.setPointerCapture(e.pointerId);
  }
});
dialog.addEventListener("pointermove", (e) => {
  if (pull !== undefined) dialog.style.translate = "0 " + Math.max(0, e.clientY - pull) + "px";
});
dialog.addEventListener("pointerup", (e) => {
  if (pull === undefined) return;
  const y = pull;
  pull = undefined;
  dialog.style.translate = "";
  if (e.clientY - y > 74) closePanel();
});
dialog.addEventListener("pointercancel", () => {
  pull = undefined;
  dialog.style.translate = "";
});
dialog.addEventListener(
  "toggle",
  (e) => {
    const el = e.target,
      area = el.closest(".modbody");
    if (!area || !el.matches("details[open]")) return;
    if (el.hasAttribute("data-restored")) {
      el.removeAttribute("data-restored");
      return;
    }
    const delta = el.getBoundingClientRect().bottom - area.getBoundingClientRect().bottom;
    if (delta > 0)
      area.scrollBy({
        top: Math.min(delta + 12, el.getBoundingClientRect().top - area.getBoundingClientRect().top),
        behavior: reduced.matches ? "instant" : "smooth",
      });
  },
  true,
);

// The online entry point supplies metadata after fetching a guide. Local and
// file readers already have the data in the page when the script runs.
export function startReader(publication = null) {
  online = publication;
  guide = guideSchema.parse(JSON.parse($("#guide").textContent));
  model = presentation(guide);
  ({ row, activity, places } = model);
  originalRows = guide.groups.map((t) => t.selected);
  shareBase = online
    ? new URL("/t/" + online.id, location.href).href
    : onDisk
      ? location.href
      : new URL("/g/" + guide.version, location.href).href;
  readEntry();
  window.addEventListener("hashchange", readEntry);
}
