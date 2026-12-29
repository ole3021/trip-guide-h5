import { featureLabels, choicesFor } from "./reader.js";
import * as share from "./share.js";
import { mapLink, matcher, publicLink, publicPhone, qrCode } from "./reader-tools.js";
import { timeSpan, duration as formatMinutes, conditions, timing } from "./presentation.js";

export const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export const ico = (n) => '<svg aria-hidden="true" class="ico"><use href="#icon-' + n + '"/></svg>';
export const button = (op, body, cls = "", attrs = "") =>
  '<button type="button" class="' +
  cls +
  '" data-action="' +
  esc(op) +
  '" ' +
  attrs +
  ">" +
  body +
  "</button>";
export const ib = (op, i, name, attrs = "") =>
  button(op, ico(i), "iconbtn", 'aria-label="' + esc(name) + '" ' + attrs);
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Render from a snapshot. Preview sheets never mutate the selected rows.
export function views(
  guide,
  model,
  {
    index,
    allRows,
    originalRows,
    openedRows,
    received,
    editing,
    view,
    sheet,
    canUndo,
    onDisk,
    online,
    shareBase,
  },
) {
  const { row, activity, place, places, summary, shortAction } = model;
  const group = guide.groups[index];
  const originalReceived = () => received && same(allRows, openedRows);
  const canCompare = (k) => group.pool.some((x) => k !== x);
  const scopeLabel = guide.mode === "day" ? "当天" : "本组";
  const duration = (k) => formatMinutes(row(k).durationMinutes);
  const active = () => allRows[index],
    edited = () => !same(allRows, originalRows),
    groupChanged = () => !same(active(), originalRows[index]);
  const numberDay = (d) => "第 " + (d + 1) + " 天";
  function dayLabel(i, ids = allRows[i]) {
    const date = guide.groups[i].date;
    if (!date) return guide.mode === "day" ? numberDay(i) : summary(i, ids).name;
    const [, m, d] = date.split("-").map(Number);
    const week = "周" + "日一二三四五六"[new Date(date + "T12:00:00Z").getUTCDay()];
    return m + " 月 " + d + " 日 " + week;
  }
  const timeLabel = (k) => {
    const { start, label } = timing(row(k));
    return start ? start + " " + label : label;
  };
  const fullDate = (i, ids) =>
    guide.groups[i].date ? guide.groups[i].date.slice(0, 4) + " 年 " + dayLabel(i) : dayLabel(i, ids);

  const pendingCount = (arr) => arr.filter((id) => row(id).pending).length;
  const total = (rows) => rows.reduce((n, a) => n + a.length, 0);
  const featureTone = {
    scenery: "pine",
    photography: "pine",
    stroll: "pine",
    hiking: "pine",
    food: "ochre",
    tea: "ochre",
    coffee: "ochre",
    relax: "ochre",
    exhibition: "iris",
    heritage: "iris",
    performance: "iris",
    festival: "iris",
  };
  const featureIcon = {
    hiking: "trekking",
    coffee: "coffee",
    heritage: "building-monument",
    market: "building-store",
    festival: "confetti",
    scenery: "mountain",
    photography: "camera",
    stroll: "walk",
    food: "tools-kitchen-2",
    tea: "cup",
    relax: "armchair",
    exhibition: "building-bank",
    performance: "music",
    craft: "palette",
    interactive: "users",
    boat: "sailboat",
  };
  const tags = (k) =>
    '<span class="tags">' +
    activity(k)
      .features.map(
        (f) =>
          '<span class="tag ' + (featureTone[f] || "blue") + '">' + esc(featureLabels[f] || f) + "</span>",
      )
      .join("") +
    (row(k).pending ? '<span class="tag warn">待核实</span>' : "") +
    "</span>";
  function critical(k) {
    return conditions(row(k), activity(k)).join(" · ");
  }
  function originLabel() {
    return originalReceived() ? "收到的安排" : edited() ? "已调整" : "";
  }
  function validity() {
    const options = {
      timeZone: online.timeZone,
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    };
    let date;
    try {
      date = new Intl.DateTimeFormat("zh-CN", options).format(new Date(online.expiresAt));
    } catch {
      // A device with an older time-zone database can still read the guide.
      date = new Date(online.expiresAt).toISOString().slice(0, 16).replace("T", " ") + " UTC";
    }
    return '有效至 <time datetime="' + esc(online.expiresAt) + '">' + esc(date) + "</time>";
  }
  function diaryHeader() {
    return (
      '<header class="journal"><div class="identity"><i>' +
      ico("book-2") +
      "</i><h1>" +
      esc(guide.title) +
      "</h1>" +
      (guide.example ? "<small>历史模拟</small>" : "") +
      '</div><div class="tools">' +
      button("overview", ico("search") + "全程", "textbtn", 'aria-label="全程概览与搜索"') +
      button("share", ico("share-3") + "分享", "mainbtn small") +
      "</div></header>" +
      (online?.offline
        ? '<p class="cached" role="status">' +
          ico("wifi-off") +
          "离线副本可能未同步最新安排" +
          button("refresh", "重新加载", "linkbtn") +
          "</p>"
        : "")
    );
  }
  function rails() {
    const days = guide.groups
      .map((g, i) => {
        const label = dayLabel(i);
        const [d, week] = g.date ? label.split(" 日 ") : [label, ""];
        const title = summary(i, allRows[i]).name;
        return button(
          "day:" + i,
          '<span class="wd">' +
            esc(week) +
            '</span><span class="dd">' +
            esc(d) +
            (g.date ? " 日" : "") +
            "</span>" +
            (title !== label ? "<strong>" + esc(title) + "</strong>" : "") +
            "<small>" +
            (allRows[i].length ? allRows[i].length + " 项" : "留空") +
            "</small>",
          guide.mode === "day" ? "datebtn" : "datebtn untimed",
          'aria-pressed="' +
            (index === i) +
            '" aria-label="' +
            (guide.mode === "day" ? "" : "第 " + (i + 1) + " 组，") +
            esc(fullDate(i)) +
            "，" +
            allRows[i].length +
            ' 项"',
        );
      })
      .join("");
    const points = [
      ...new Map(
        active()
          .map((k) => place(k))
          .filter(Boolean)
          .map((p) => [p.id, p]),
      ).values(),
    ];
    const pins = points.filter((p) => p.point);
    let mini = "";
    if (view === "list" && pins.length) {
      const caption =
        "<span>" +
        ico("map-pin") +
        scopeLabel +
        "地图 · " +
        pins.length +
        " 处" +
        ico("arrow-up-right") +
        "</span>";
      const alt = "展开" + scopeLabel + "地图，" + pins.map((p) => p.name).join("、");
      const map = '<canvas id="mini" width="622" height="520" aria-hidden="true"></canvas>';
      const attribution =
        '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>';
      mini =
        '<section class="miniplace">' +
        (editing
          ? '<div class="minimap">' + map + "</div>"
          : button("view:map", map + caption, "minimap", 'aria-label="' + esc(alt) + '"')) +
        attribution +
        "</section>";
    }
    const missing = points.filter((p) => !p.point);
    if (missing.length && view === "list")
      mini +=
        '<section class="place-notes">' +
        missing
          .map((p) => "<strong>" + ico("map-pin") + esc(p.name) + "</strong>" + esc(p.location))
          .join("") +
        "<small>暂无可靠坐标</small></section>";
    const nav =
      guide.groups.length === 1 && guide.mode !== "day"
        ? ""
        : '<nav aria-label="切换分组" class="datebar">' + days + "</nav>";
    return nav || mini ? '<aside class="margin">' + nav + mini + "</aside>" : "";
  }
  function dayHeading() {
    const ids = active(),
      count = ids.length,
      origin = originLabel();

    const { name: heading, brief } = summary(index, ids);
    const kind =
      guide.mode === "day"
        ? numberDay(index)
        : group.unordered
          ? "自由清单"
          : guide.groups.length === 1
            ? "当前安排"
            : "第 " + (index + 1) + " 组";
    const day =
      '<div class="daytitle"><p>' +
      kind +
      "<span>·</span>" +
      (count ? count + " 项安排" : "留空") +
      (origin ? "<span>·</span>" + origin : "") +
      "</p><h2>" +
      esc(heading) +
      "</h2></div>";
    const controls = editing
      ? button("done", "完成", "mainbtn small")
      : button(
          "view:" + (view === "list" ? "map" : "list"),
          ico(view === "list" ? "map" : "list-details") + (view === "list" ? "地图" : "清单"),
          "textbtn",
        ) + ib("options", "dots", "更多操作");
    let intro = brief ? '<p class="group-sub">' + esc(brief) + "</p>" : "";
    if (brief.length > 62) {
      const lead = brief.match(/^.{1,56}?[。！？]/u)?.[0];
      const preview = lead || "查看安排说明";
      intro =
        '<details class="group-sub"><summary>' +
        esc(preview) +
        ico("chevron-down") +
        "</summary><p>" +
        esc(brief.slice(lead?.length ?? 0)) +
        "</p></details>";
    }
    return '<div class="dayhead">' + day + '<div class="daycontrols">' + controls + "</div></div>" + intro;
  }
  function editorRow(k, n) {
    const c = activity(k);
    return (
      '<article data-row="' +
      k +
      '" class="visit editline">' +
      (group.unordered
        ? "<span></span>"
        : button("grip:" + k, ico("grip-vertical"), "iconbtn grip", 'aria-label="拖动调整顺序"')) +
      "<div><strong>" +
      esc(c.name) +
      "</strong><small>" +
      esc(timeLabel(k)) +
      " · " +
      duration(k) +
      (row(k).pending ? " · 待核实" : "") +
      '</small></div><div class="editbuttons">' +
      (group.unordered
        ? ""
        : ib("up:" + k, "arrow-up", "上移", n === 0 ? "disabled" : "") +
          ib("down:" + k, "arrow-down", "下移", n === active().length - 1 ? "disabled" : "")) +
      ib("remove:" + k, "trash", "移除 " + c.name) +
      "</div></article>"
    );
  }
  function rowHTML(k, n) {
    return editing ? editorRow(k, n) : readingRow(k);
  }

  function list() {
    if (!active().length) {
      const count = group.pool.length;
      const pending = pendingCount(group.pool);
      const note = pending === count
        ? count + " 项候选的参与条件均待核实。"
        : pending
          ? count + " 项候选中有 " + pending + " 项待核实。"
          : "想出发时，原来的 " + count + " 项活动还在。";
      return (
        '<div class="blank">' +
        ico("sun") +
        "<h3>" +
        (guide.mode === "day" ? "这一天留给自己" : "这里暂时留空") +
        "</h3><p>" +
        note +
        '</p><div class="btnrow">' +
        button("pool", "查看全部活动", "mainbtn") +
        (groupChanged() ? button("restore", "恢复原推荐", "outline") : "") +
        "</div></div>"
      );
    }
    return '<div class="entries">' + active().map(rowHTML).join("") + "</div>";
  }
  function mapView() {
    const extras = group.pool.filter((k) => !active().includes(k));
    const line = (id, n, selected) =>
      button(
        "detail:" + id,
        '<span class="mapnum ' +
          (selected ? "" : "off") +
          '">' +
          (selected ? (group.unordered ? "✓" : n + 1) : "+") +
          "</span><span><b>" +
          esc(activity(id).name) +
          "</b><small>" +
          esc(place(id)?.location || "未提供固定地点") +
          "</small>" +
          (row(id).pending ? '<em class="flag">待核实</em>' : "") +
          "</span>" +
          ico("chevron-right"),
        "mapline",
      );
    return (
      '<div id="street"></div><div class="mapindex"><h3>已选活动 · ' +
      active().length +
      "</h3>" +
      (active().length
        ? active()
            .map((k, n) => line(k, n, true))
            .join("")
        : "<p>当前留空，仍可查看候选地点。</p>") +
      (extras.length
        ? "<h3>其他选择 · " + extras.length + "</h3>" + extras.map((k, n) => line(k, n, false)).join("")
        : "") +
      "</div>"
    );
  }

  function journal() {
    const changed =
      groupChanged() && active().length && !group.unordered
        ? '<p class="changehint">' + ico("clock") + "时间仍按原建议显示，转场请自行预留。</p>"
        : "";
    const bottom = editing
      ? '<div class="editfoot">' +
        button("clear", ico("trash") + scopeLabel + "留空", "textbtn danger") +
        button("done", ico("check") + "完成整理", "mainbtn small") +
        "</div>"
      : '<div class="tail">' +
        (active().length && view === "list"
          ? button("pool", ico("plus") + "全部活动 · " + group.pool.length, "textbtn morepool")
          : "") +
        button("prep", ico("book") + "行前准备", "textbtn mobileprep") +
        "</div>";
    const board =
      '<main id="reading" tabindex="-1">' +
      dayHeading() +
      changed +
      (view === "map" ? mapView() : list()) +
      bottom +
      "</main>";

    const extras =
      '<footer class="imprint"><span>Trip Guide</span>' +
      button("original", "原推荐说明", "textbtn") +
      (online || onDisk ? "" : button("file", ico("folder-open") + "打开指南", "textbtn")) +
      button("top", ico("arrow-up") + "回到顶部", "textbtn") +
      (online ? '<small class="validity">' + validity() + "</small>" : "") +
      "</footer>";
    return (
      '<div class="journalpage' +
      (editing ? " editing" : "") +
      '">' +
      diaryHeader() +
      '<div class="spread2">' +
      rails() +
      board +
      "</div>" +
      extras +
      "</div>"
    );
  }

  function availableFor(id) {
    const linked = row(id).alternatives || [];
    return (linked.length ? linked : group.pool).filter((k) => k !== id && !active().includes(k));
  }
  function readingRow(k) {
    const c = activity(k),
      note = critical(k),
      r = row(k);
    const { start, label } = timing(r);
    const when = start
      ? "<b>" + esc(start) + "</b><span>" + esc(label) + "</span>"
      : '<span class="flexible">' + esc(label) + "</span>";
    const meta =
      '<span class="a-meta"><span class="a-slot">' +
      when +
      '<span class="a-length">' +
      duration(k) +
      "</span></span>" +
      tags(k) +
      "</span>";
    const text =
      '<span class="a-text"><span class="a-title">' +
      esc(c.name) +
      '</span><span class="a-intro">' +
      esc(c.summary) +
      "</span></span>";
    const condition = note
      ? '<span class="a-condition">' +
        ico(r.pending ? "alert-circle" : "ticket") +
        "<span>" +
        esc(note) +
        "</span></span>"
      : "";

    return (
      '<article class="visit a-row" data-row="' +
      esc(k) +
      '">' +
      button(
        "detail:" + k,
        meta + text + condition + ico("chevron-right"),
        "read",
        'aria-haspopup="dialog"',
      ) +
      "</article>"
    );
  }

  const paragraphs = (txt) => "<p>" + esc(txt) + "</p>";
  const callout = (txt, icon = "info-circle") =>
    '<div class="message">' + ico(icon) + "<span>" + esc(txt) + "</span></div>";
  const actionRow = (body) => '<div class="btnrow">' + body + "</div>";
  const groupRows = (rows, nav = false) => {
    return rows
      .map((ids, i) => {
        const contentText =
          '<span class="rowtitle">' +
          esc(fullDate(i, ids)) +
          " · " +
          ids.length +
          " 项" +
          (pendingCount(ids) ? " · " + pendingCount(ids) + " 待核实" : "") +
          (nav ? ico("chevron-right") : "") +
          '</span><span class="itinerary">' +
          (ids.length
            ? ids
                .map((id) => esc(activity(id).name) + (row(id).pending ? "（待核实）" : ""))
                .join(guide.groups[i].unordered ? "、" : " → ")
            : "留空，暂不安排") +
          "</span>";
        return nav
          ? button("day:" + i, contentText, "sumday " + (i === index ? "active" : ""))
          : '<div class="sumday">' + contentText + "</div>";
      })
      .join("");
  };
  function results(query = "") {
    if (!query.trim()) return groupRows(allRows, true);
    const hits = [];
    const matches = matcher(query);
    for (const [i, group] of guide.groups.entries()) {
      const date = fullDate(i);
      const { name, brief } = summary(i, allRows[i]);
      if (matches(group.date, date, name, brief, guide.mode === "day" ? numberDay(i) : "")) {
        hits.push(
          button(
            "day:" + i,
            esc(date) + (date !== name ? " · " + esc(name) : "") + ico("chevron-right"),
            "wide rowoption",
          ),
        );
      }
      for (const k of group.pool) {
        const info = activity(k),
          where = place(k);
        if (
          !matches(
            info.name,
            info.summary,
            info.check,
            info.features.map((f) => featureLabels[f]).join(" "),
            where?.city,
            where?.name,
            where?.area,
            where?.location,
            timeLabel(k),
            info.notes.map((n) => n.label + " " + n.body).join(" "),
            info.facts.map((f) => f.claim).join(" "),
          )
        )
          continue;
        const state = allRows[i].includes(k) ? "已选" : "未选";
        hits.push(
          button(
            "jump:" + i + ":" + k,
            "<small>" +
              esc(date) +
              " · " +
              state +
              (row(k).pending ? " · 待核实" : "") +
              '</small><span class="rowtitle">' +
              esc(info.name) +
              ico("chevron-right") +
              "</span>" +
              (where ? "<small>" + esc(where.name + " · " + where.location) + "</small>" : ""),
            "sumday",
          ),
        );
      }
    }
    for (const note of guide.preparation) {
      if (matches(note.label, note.body))
        hits.push(
          '<section class="sumday"><small>行前准备 · 原推荐</small><strong>' +
            esc(note.label) +
            "</strong>" +
            paragraphs(note.body) +
            "</section>",
        );
    }
    for (const gap of guide.gaps) if (matches(gap)) hits.push(callout("待核实 · " + gap));
    return hits.join("") || "<p>没有找到相关内容。试试地点名、日期或活动关键词。</p>";
  }
  function comparisonHeader(from, cycle, k) {
    if (!from) return "";
    const a = row(from);
    const summary = (a.session ? a.session.start + " 场次 · " : "") + duration(from);
    const browse =
      cycle?.length > 1
        ? '<span class="browse">' +
          ib("next:-1", "chevron-left", "上一个备选") +
          '<span aria-live="polite">' +
          (cycle.indexOf(k) + 1) +
          " / " +
          cycle.length +
          "</span>" +
          ib("next:1", "chevron-right", "下一个备选") +
          "</span>"
        : "<span>" + esc(summary) + "</span>";
    return (
      '<div class="comparing"><strong>当前 · ' + esc(activity(from).name) + "</strong>" + browse + "</div>"
    );
  }
  function actionsFor(k, from, detail = false) {
    const i = active().indexOf(k);
    if (i >= 0) {
      if (!detail || from || sheet?.preview) {
        return (
          '<span class="kept">' +
          ico("check") +
          (group.unordered ? "已在清单" : "已在清单 · 第 " + (i + 1) + " 项") +
          "</span>"
        );
      }
      const count = availableFor(k).filter((id) => !row(id).pending).length;
      const label =
        count && row(k).alternatives?.length
          ? "查看 " + count + " 个备选"
          : row(k).alternatives?.length
            ? "查看关联活动"
            : "查看其他活动";
      return (
        '<div class="read-actions">' +
        button("remove:" + k, "移出清单", "subtle") +
        (canCompare(k) ? button("choices:" + k, ico("arrows-exchange") + label, "mainbtn") : "") +
        "</div>"
      );
    }
    if (row(k).pending) return button("pending:" + k, "查看待核条件", "textbtn warn");
    if (!from) return button("add:" + k + ":", ico("plus") + "加入清单", "mainbtn");
    return (
      button(
        "add:" + k + ":" + from,
        ico("plus") + "额外加入",
        "also",
        'aria-label="保留' + esc(shortAction(from)) + "，额外加入" + esc(shortAction(k)) + '"',
      ) + button("replace:" + from + ":" + k, "换成" + esc(shortAction(k)), "mainbtn")
    );
  }
  function option(k, from, compact = false) {
    const a = row(k),
      c = activity(k),
      note = critical(k);
    const parts = c.name.split(" · ");
    const name =
      parts.length === 2
        ? esc(parts[0]) + '<span class="project"> · ' + esc(parts[1]) + "</span>"
        : esc(c.name);
    const title =
      '<span class="option-title"><strong>' +
      name +
      '</strong><span class="duration">' +
      duration(k) +
      "</span>" +
      ico("chevron-right") +
      "</span>";
    const intro = '<span class="leadline">' + esc(c.summary) + "</span>";
    const when = timeLabel(k);
    const meta =
      compact && when === "时间自选"
        ? ""
        : '<span class="option-meta">' + (compact ? "" : tags(k)) + esc(when) + "</span>";
    const condition = note
      ? '<span class="attention">' +
        ico(a.pending ? "alert-circle" : "info-circle") +
        "<span>" +
        esc(note) +
        "</span></span>"
      : "";
    return (
      '<article class="candidate">' +
      button("detail:" + k + ":" + (from || ""), title + intro + meta + condition, "peek") +
      '<div class="decide">' +
      actionsFor(k, from) +
      "</div></article>"
    );
  }
  function poolSheet(s) {
    const from = s.from,
      related = s.kind === "choices" && !!row(from).alternatives?.length;
    const options = choicesFor(guide, group, { forId: related ? from : undefined, selected: active() })
      .map((o) => o.id)
      .filter((k) => k !== from);
    const filters = ["all", ...new Set(options.flatMap((k) => activity(k).features))];
    const matching = options.filter(
      (k) => !s.filter || s.filter === "all" || activity(k).features.includes(s.filter),
    );
    const filter =
      related && options.length <= 3
        ? ""
        : '<div class="filters">' +
          filters
            .map((f) =>
              button(
                "filter:" + f,
                f === "all" ? "全部" : ico(featureIcon[f] || "leaf") + featureLabels[f],
                "chip",
                'aria-pressed="' + ((s.filter || "all") === f) + '"',
              ),
            )
            .join("") +
          "</div>";

    const title = related ? shortAction(from) + "的备选" : from ? scopeLabel + "其他活动" : "全部活动";
    const more = related
      ? button("scope:pool", "查看" + scopeLabel + "全部活动" + ico("chevron-right"), "all-link")
      : "";
    const cards = matching.map((k) => option(k, from, related)).join("");
    return [
      title,
      comparisonHeader(from) +
        filter +
        '<div class="compare-grid' +
        (matching.length === 1 ? " one" : "") +
        '">' +
        cards +
        "</div>" +
        more,
    ];
  }
  function sourceLink(id) {
    const x = guide.sources.find((source) => source.id === id);
    if (!x) return "";
    return (
      '<a class="source" href="' +
      esc(x.url) +
      '" target="_blank" rel="noopener noreferrer">' +
      ico("external-link") +
      esc(new URL(x.url).hostname) +
      " · 查阅于 " +
      esc(x.retrievedAt.slice(0, 10)) +
      (x.truncated ? "（正文截取）" : "") +
      "</a>"
    );
  }
  function placeActions(where) {
    const map = mapLink(where.point);
    const link = map
      ? '<a href="' +
        esc(map.url) +
        '" target="_blank" rel="noopener noreferrer" aria-label="在' +
        map.name +
        "查看" +
        esc(where.point.landmark) +
        '一带">' +
        ico("arrow-up-right") +
        map.name +
        "</a>"
      : "";
    const hint =
      map && where.name !== where.point.landmark
        ? "<small>地图仅标示" + esc(where.point.landmark) + "一带。</small>"
        : "";
    return (
      hint +
      '<div class="place-actions">' +
      link +
      button("copyname:" + where.id, "复制名称") +
      button("copyaddress:" + where.id, ico("copy") + "复制地址") +
      '</div><div id="copyfeedback" role="status"></div>'
    );
  }
  function detailSheet(k, from) {
    const a = row(k),
      info = activity(k),
      where = place(k);
    const questions = info.notes.slice(0, 2).map((n) => [n.label, n.body]);
    const { remaining } = timing(a);
    const schedule = [timeLabel(k), ...remaining];
    const time =
      '<div class="schedule">' +
      schedule.map((t) => "<span>" + esc(t) + "</span>").join("") +
      '</div><span class="stay">建议停留 ' +
      duration(k) +
      (a.walkingMinutes ? " · 步行约 " + a.walkingMinutes + " 分钟" : "") +
      "</span>";
    const warning = [
      a.pending ? "待核实 · " + a.pending : "",
      a.booking?.basis === "user" ? "请核实本人预约，收到指南不会转移门票。" : "",
      ...info.facts.filter((f) => f.lastAdmission).map((f) => f.lastAdmission + " 停止入场"),
      a.announcement?.caveat || info.check,
    ]
      .filter(Boolean)
      .join(" · ");
    const alert = warning
      ? '<div class="attention">' +
        ico(a.pending ? "alert-circle" : a.session || a.booking ? "ticket" : "info-circle") +
        "<span>" +
        esc(warning) +
        "</span></div>"
      : "";
    let address = "";
    if (where) {
      const label = where.location.includes(where.name)
        ? where.location
        : where.name + " · " + where.location;
      const body = ico("map-pin") + "<span>" + esc(label) + "</span>";
      address = where.point
        ? button(
            "locate:" + where.id,
            body + ico("chevron-right"),
            "addr",
            'aria-label="查看地图，' + esc(label) + '"',
          )
        : '<div class="addr plain">' + body + "<small>暂无可靠坐标</small></div>";
      address += placeActions(where);
    }
    const calls = [...new Set(info.facts.map(publicPhone).filter(Boolean))]
      .map(
        (phone) =>
          '<a class="phone" href="tel:' +
          phone.replace(/\D/g, "") +
          '">' +
          ico("phone") +
          "拨打 " +
          esc(phone) +
          "</a>",
      )
      .join("");
    const heading =
      '<h2 class="heading">' + esc(info.name) + '</h2><p class="leadline">' + esc(info.summary) + "</p>";
    const tips = '<div class="tips">' + time + alert + address + calls + "</div>";
    const parts = questions.map(([q, answer]) => "<h3>" + esc(q) + "</h3>" + paragraphs(answer)).join("");
    const fold = (label, body) =>
      "<details><summary>" +
      esc(label) +
      ico("chevron-down") +
      '</summary><div class="fold-body">' +
      body +
      "</div></details>";
    const notes = info.notes
      .slice(2)
      .map((n) => fold(n.label + (/吗$/.test(n.label) ? "？" : ""), paragraphs(n.body)))
      .join("");
    const notice = a.announcement;
    const announcement = notice
      ? "<strong>公告适用期 · " +
        esc(notice.first + " 至 " + notice.last) +
        "</strong>" +
        paragraphs(notice.details.map((t) => t.claim).join(" ")) +
        paragraphs(notice.caveat) +
        sourceLink(notice.sourceId)
      : "";
    const kinds = { standing: "常规规则", historical: "历史参考", background: "背景资料" };
    const facts = info.facts
      .map((f) => {
        const hours = f.hours ? " · 开放 " + timeSpan(f.hours) : "";
        const last = f.lastAdmission ? " · " + f.lastAdmission + " 停止入场" : "";
        return (
          '<div class="fact"><strong>' +
          esc(kinds[f.kind] + hours + last) +
          "</strong>" +
          paragraphs(f.claim) +
          sourceLink(f.sourceId) +
          "</div>"
        );
      })
      .join("");
    const context =
      "<strong>原推荐中的安排</strong>" +
      paragraphs(a.idea) +
      (a.suggested ? "<small>原建议时段 " + esc(timeSpan(a.suggested)) + "</small>" : "") +
      (!group.unordered && group.selected.includes(k) && a.transferMinutes
        ? "<small>原顺序预留 " + a.transferMinutes + " 分钟转场，换项或调序后请自行核对。</small>"
        : "");
    const noticeTitle = notice ? "场次、票务与资料来源" : facts ? "到访提示与资料来源" : "到访提示与原安排";
    const practical = fold(
      noticeTitle,
      paragraphs(info.check) +
        (info.risks.length ? paragraphs(info.risks.join(" · ")) : "") +
        announcement +
        facts +
        context +
        "<strong>玩法与建议</strong>" +
        paragraphs(info.how) +
        paragraphs(info.why) +
        (a.returnReason ? paragraphs(a.returnReason) : "") +
        tags(k),
    );
    const body =
      comparisonHeader(from, sheet.cycle, k) +
      '<div class="story">' +
      heading +
      tips +
      parts +
      notes +
      practical +
      "</div>";
    return [
      from ? shortAction(from) + "的备选" : "活动详情",
      body,
      '<div class="stickyactions"><div class="decide">' + actionsFor(k, from, true) + "</div></div>",
    ];
  }
  function choicePanel(s) {
    const id = s.id,
      arr = group.pool.filter((x) => place(x)?.id === id);
    return [
      places[id].name,
      paragraphs(places[id].location) +
        placeActions(places[id]) +
        (arr.length > 1 ? callout("同址有多项安排，请分别核对时间和参与条件。") : "") +
        arr.map((k) => option(k)).join(""),
    ];
  }
  function sharePanel() {
    const code = share.encode(guide, allRows),
      link = online ? publicLink(guide, allRows, shareBase) : share.link(guide, allRows, shareBase);

    const offlineText = onDisk
      ? "跨设备时请发送离线网页，或在同版指南中输入短码。"
      : "本机链接仅限这台电脑。跨设备请发送离线指南，或在同版指南中输入短码。";
    const shareBlock =
      '<div class="sharecode"><span>同版指南的分享码</span><div><strong>' +
      code +
      "</strong>" +
      button("copycode", ico("copy") + "复制短码", "outline") +
      "</div></div>";
    if (online) {
      const qr = qrCode(link);
      return [
        "分享当前安排",
        "<h2>" +
          esc(guide.title) +
          " · " +
          total(allRows) +
          " 项</h2>" +
          "<small>任何获得链接的人都能查看整份指南和备选活动。</small><small>" +
          validity() +
          "</small>" +
          actionRow(
            button("native", ico("share-3") + "分享", "mainbtn") +
              button("copyurl", ico("link") + "复制链接", "outline"),
          ) +
          '<div id="copyfeedback" role="status"></div>' +
          (qr
            ? '<figure class="qr">' + qr + "<figcaption>扫码在手机上打开</figcaption></figure>"
            : "<p>当前安排较长，请直接复制链接分享。</p>") +
          (edited() ? paragraphs("链接包含你的选择。发布者更新指南后，请重新分享调整过的安排。") : "") +
          '<a class="wide linkbtn" href="' +
          esc(link) +
          '" target="_blank" rel="noopener noreferrer">' +
          ico("external-link") +
          "收件人预览</a>" +
          shareBlock +
          groupRows(allRows) +
          button("import", "输入朋友的短码" + ico("chevron-right"), "wide linkbtn"),
      ];
    }
    return [
      "分享当前安排",
      "<h2>" +
        esc(guide.title) +
        " · " +
        total(allRows) +
        " 项</h2>" +
        paragraphs("包含所有天数或区域的选择、顺序和留白。预览与筛选不会发出去。") +
        shareBlock +
        actionRow(
          (onDisk ? "" : button("copyurl", ico("link") + "复制本机链接", "outline")) +
            '<a class="outline" href="' +
            esc(link) +
            '" target="_blank" rel="noopener noreferrer">' +
            ico("external-link") +
            "收件人预览</a>",
        ) +
        '<div id="copyfeedback" role="status"></div>' +
        paragraphs(offlineText) +
        button("download", ico("download") + "另存为离线指南", "wide mainbtn") +
        "<small>文件含这份指南的全部可选活动和公开资料。刷新会回到打开时的安排。分享不会转移门票。</small>" +
        groupRows(allRows) +
        button("import", "输入朋友的短码" + ico("chevron-right"), "wide linkbtn"),
    ];
  }
  function confirmation(s) {
    if (s.kind === "pending")
      return [
        "这项还需确认",
        "<h2>" +
          esc(activity(s.id).name) +
          "</h2>" +
          callout(row(s.id).pending, "alert-circle") +
          paragraphs("加入后，自己和朋友都会看到「待核实」。其他安排不会被移除。"),
        actionRow(
          button("back", "先不加", "outline") +
            button("add:" + s.id + ":" + (s.from || ""), "仍加入，待核实", "mainbtn"),
        ),
      ];
    if (s.kind === "importCheck")
      return [
        "确认这份安排",
        paragraphs("载入后会采用朋友的安排。刷新仍回到最初打开的页面，想保留这一版请另存或分享。") +
          groupRows(s.rows),
        actionRow(button("back", "取消", "outline") + button("applycode", "载入安排", "mainbtn")),
      ];
    const text = {
      clear: ["留空当前分组？", "原来的活动仍在全部活动里，真实预约不受影响。", "确认留空"],
      restore: ["恢复这组原推荐？", "仅当前分组恢复，其他分组的调整会保留。", "恢复本组"],
      reset: ["恢复整份原推荐？", "全部分组恢复到最初的推荐。可以撤销。", "恢复原推荐"],
      revert: ["回到收到时的安排？", "会恢复分享人选好的活动、顺序与留空。", "回到收到时"],
    }[s.kind];
    return [
      text[0],
      paragraphs(text[1]),
      actionRow(button("back", "取消", "outline") + button("confirm:" + s.kind, text[2], "mainbtn")),
    ];
  }
  function contentFor(s) {
    switch (s.kind) {
      case "overview":
        return [
          "全程概览",
          '<div class="finder"><label for="query">' +
            ico("search") +
            '<input id="query" type="search" autocomplete="off" aria-label="搜索整份指南" ' +
            'placeholder="搜日期、地点、活动或地址" value="' +
            esc(s.query) +
            '"></label>' +
            '<div class="shortcuts">' +
            button("find:all", "全部", "linkbtn") +
            button("find:stay", "住宿", "linkbtn") +
            button("find:food", "餐饮", "linkbtn") +
            button("prep", ico("book") + "行前准备", "linkbtn") +
            button("original", "原推荐", "linkbtn") +
            "</div></div>" +
            '<div id="matches" aria-live="polite">' +
            results(s.query) +
            "</div>" +
            button("options", "选择与恢复" + ico("chevron-right"), "wide linkbtn"),
        ];
      case "original":
        return [
          "原推荐说明",
          callout("以下说明对应原推荐，调整清单后不自动改写。") +
            "<h2>" +
            esc(guide.title) +
            "</h2>" +
            paragraphs(guide.intro) +
            (guide.gaps.length ? callout("待核实 · " + guide.gaps.join(" ")) : "") +
            groupRows(originalRows) +
            guide.groups
              .map(
                (v, i) =>
                  "<details><summary>" +
                  esc(fullDate(i, originalRows[i])) +
                  (guide.groups[i].unordered ? " · 原推荐" : " · 原路线") +
                  ico("chevron-down") +
                  "</summary>" +
                  paragraphs(v.advice) +
                  "</details>",
              )
              .join("") +
            guide.preparation
              .map(
                (n) =>
                  "<details><summary>" +
                  esc(n.label) +
                  ico("chevron-down") +
                  "</summary>" +
                  paragraphs(n.body) +
                  "</details>",
              )
              .join("") +
            (edited() ? button("reset", "恢复原推荐", "wide outline") : ""),
        ];

      case "prep": {
        const arr = allRows.flat();
        const reminders = allRows.flatMap((ids, i) =>
          ids.length
            ? [
                "<h3>" + esc(fullDate(i)) + "</h3>",
                ...ids.map((k, n) => {
                  const a = row(k),
                    c = activity(k);
                  const notes = [
                    a.retained || a.session || a.suggested ? timeLabel(k) : "",
                    critical(k),
                    c.check,
                  ].filter(Boolean);
                  return (
                    '<section class="prepare"><span>' +
                    (n + 1) +
                    "</span><div><h3>" +
                    esc(c.name) +
                    "</h3>" +
                    paragraphs(notes.join(" · ")) +
                    (a.booking ? paragraphs("原安排说明 · " + a.idea) : "") +
                    "</div></section>"
                  );
                }),
              ]
            : [],
        );
        const removed = originalRows.flat().some((k) => row(k).booking && !arr.includes(k));
        const originalNotes =
          guide.preparation.map((n) => "<h3>" + esc(n.label) + "</h3>" + paragraphs(n.body)).join("") +
          (guide.gaps.length ? callout(guide.gaps.join(" ")) : "");
        const general =
          edited() && originalNotes
            ? "<details><summary>原推荐的行前说明" +
              ico("chevron-down") +
              "</summary>" +
              originalNotes +
              "</details>"
            : originalNotes;
        return [
          "行前准备",
          (guide.example ? callout("模拟指南，预约与场次仅供参考。", "ticket") : "") +
            (reminders.join("") || "<p>当前没有选中的活动。</p>") +
            general +
            (removed ? callout("移出清单不会取消实际预约。") : "") +
            button("original", "原推荐与详细资料" + ico("chevron-right"), "wide linkbtn"),
        ];
      }

      case "pool":
      case "choices":
        return poolSheet(s);
      case "place":
        return choicePanel(s);
      case "locate":
        return [
          "活动位置",
          '<div id="spot-map"></div><p id="spot-location" aria-live="polite"></p><div id="spot-actions"></div>',
        ];
      case "detail":
        return detailSheet(s.id, s.from);
      case "options":
        return [
          "更多操作",
          paragraphs("清单只记录你想保留的安排。移除不会取消预约，调序不会更改时间。") +
            [
              ["edit", group.unordered ? "移除活动" : "整理顺序与移除", !active().length],
              ...(canUndo ? [["undo", "撤销上一步"]] : []),
              ["prep", "行前准备"],
              ["original", "查看原推荐说明"],
              ["clear", guide.mode === "day" ? "留空这一天" : "清空这组", !active().length],
              ["restore", "恢复这组原推荐", !groupChanged()],
              ...(received ? [["revert", "回到收到时的安排", same(openedRows, allRows)]] : []),
              ["reset", "恢复整份原推荐", !edited()],
            ]
              .map(([op, label, off]) =>
                button(op, esc(label) + ico("chevron-right"), "wide rowoption", off ? "disabled" : ""),
              )
              .join(""),
        ];
      case "share":
        return sharePanel();
      case "import":
        return [
          "载入朋友的安排",
          paragraphs("输入同一版「" + guide.title + "」的分享码，先预览再决定是否载入。") +
            '<form id="redeem"><label for="code">分享码</label><input id="code" required autocomplete="off" autocapitalize="characters" placeholder="输入分享码"><div id="error" role="alert"></div><button class="wide mainbtn" type="submit">预览安排</button></form>',
        ];
      case "error":
        if (online)
          return [
            "未能载入分享的选择",
            callout(s.message, "alert-circle") +
              paragraphs("仍可查看这份指南。发布者更新后，旧版选择需要重新分享。") +
              button("close", "查看当前指南", "wide mainbtn"),
          ];
        return [
          "未能打开这份分享",
          callout(s.message, "alert-circle") +
            paragraphs("未载入分享内容。请核对链接，或在对应指南中重新输入短码。") +
            button("import", "输入分享码", "wide outline"),
        ];
      default:
        return confirmation(s);
    }
  }

  return { journal, contentFor, results, placeActions };
}
