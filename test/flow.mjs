import { launch } from "./harness.mjs";
import assert from "node:assert/strict";
const { browser, origin, close } = await launch();
const report = { tests: [], errors: [], requests: [] };
const original = ["visit", "listen", "afternoon"];
const added = ["visit", "listen", "tea", "afternoon"];
const swapped = ["visit", "exhibit", "tea", "afternoon"];

async function run(viewport, scenario) {
  const touch = viewport.width < 840;
  const page = await browser.newPage({
    viewport,
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(3200);
  page.on("pageerror", (e) => report.errors.push(e.message));
  page.on("request", (r) => {
    if (new URL(r.url()).origin !== origin) report.requests.push(r.url());
  });
  const test = { viewport, name: scenario, actions: [], checks: [], failures: [] };
  report.tests.push(test);
  const sheet = page.locator("dialog[open]");
  const panel = sheet.locator(".modbody");
  const act = (key) => page.locator('[data-action="' + key + '"]:visible').last();
  const settle = () =>
    page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    );
  async function press(...keys) {
    for (const key of keys) {
      test.actions.push(key);
      if (key === "browser-back") await page.goBack();
      else if (touch) await act(key).tap();
      else await act(key).click();
      await settle();
    }
  }
  async function state() {
    return page.evaluate(() => {
      const dialog = document.querySelector("dialog[open]");
      const body = dialog?.querySelector(".modbody");
      const buttons = [...(dialog?.querySelectorAll("button[data-action]:enabled") ?? [])].filter(
        (b) => b.getClientRects().length && b.getAttribute("aria-disabled") !== "true",
      );
      return {
        kind: dialog?.dataset.kind ?? "list",
        target: dialog?.querySelector(".comparing strong")?.innerText ?? null,
        expanded: [...(body?.querySelectorAll("details") ?? [])].map((d) => d.open),
        rows: [...document.querySelectorAll("#reading article[data-row]")].map((r) => r.dataset.row),
        actions: buttons.map((b) => b.dataset.action),
        filters: buttons
          .filter((b) => b.dataset.action.startsWith("filter:") && b.getAttribute("aria-pressed") === "true")
          .map((b) => b.dataset.action),
        scroll: body?.scrollTop ?? window.scrollY,
      };
    });
  }
  function check(label, actual, expected) {
    test.checks.push({ label, actual });
    try {
      assert.deepEqual(actual, expected);
    } catch (e) {
      test.failures.push(label + ": " + e.message);
    }
  }
  async function list(label, rows) {
    const current = await state();
    check(label, [current.kind, current.rows], ["list", rows]);
  }
  async function count(expected) {
    const button = act("choices:listen");
    const label = await button.innerText();
    const digits = label.match(/\d+/g) ?? (await button.getAttribute("aria-label"))?.match(/\d+/g) ?? [];
    check("available alternatives", digits.map(Number), [expected]);
  }
  async function savedPosition(button) {
    await panel.evaluate((el) => {
      el.scrollTop = Math.min(130, el.scrollHeight - el.clientHeight);
    });
    await act(button).scrollIntoViewIfNeeded();
    await settle();
    return state();
  }
  async function restored(label, previous) {
    const current = await state();
    check(label, current, previous);
    if (current.kind !== previous.kind) throw Error("Unexpected destination after " + label);
  }
  async function preview(id, back) {
    const key = (await state()).actions.find(
      (a) => a === "detail:" + id || a.startsWith("detail:" + id + ":"),
    );
    assert.ok(key, "Selected preview missing for " + id);
    const previous = await savedPosition(key);
    await press(key);
    const current = await state();
    check(
      id + " read-only preview",
      [current.kind, current.actions.filter((a) => /^(choices|remove|add|replace|pending):/.test(a))],
      ["detail", []],
    );
    check(id + " preview leaves original selection", current.rows, added);
    check(
      id + " keeps the comparison target visible",
      [Boolean(current.target), current.target],
      [true, previous.target],
    );
    if (id === "visit") {
      await press("next:1");
      const alternative = await state();
      check(
        "filtered next keeps target and both actions",
        [alternative.target, alternative.actions.filter((a) => /^(replace|add):/.test(a)).sort()],
        [previous.target, ["add:exhibit:listen", "replace:listen:exhibit"]],
      );
      await press("next:-1");
      await restored("cycle back to read-only preview", current);
    }
    await press(back);
    await restored("return from " + id, previous);
    check(
      "replacement still targets listen",
      (await state()).actions.filter((a) => a.startsWith("replace:")),
      ["replace:listen:exhibit"],
    );
  }
  try {
    await page.goto(origin);
    await act("detail:listen").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await list("initial", original);
    await press("detail:listen");
    await count(2);
    await press("choices:listen", "add:tea:listen");
    await list("additional tea after listen", added);
    await page.evaluate(() => {
      window.scrollTo(0, 85);
    });
    await act("detail:listen").scrollIntoViewIfNeeded();
    const before = await state();
    await press("detail:listen");
    await count(1);
    if (scenario === "back" || scenario === "history") {
      const fold = panel.locator("details > summary").last();
      if (touch) await fold.tap();
      else await fold.click();
      await settle();
    }
    const detail = await savedPosition("choices:listen");
    if (scenario === "back" || scenario === "history") {
      check("expanded detail with nonzero scroll", [detail.expanded.at(-1), detail.scroll > 0], [true, true]);
    }
    await press("choices:listen");
    const choices = await savedPosition("scope:pool");
    check(
      "only unselected alternative can replace",
      choices.actions.filter((a) => a.startsWith("replace:")),
      ["replace:listen:exhibit"],
    );
    if (scenario === "replace") {
      await press("replace:listen:exhibit");
      await list("replace only the target", swapped);
      await press("options", "undo");
      await list("undo replacement keeps tea", added);
      await press("options", "undo");
      await list("undo tea", original);
    } else {
      const back = scenario === "history" ? "browser-back" : "back";
      await press("scope:pool");
      if (scenario === "close") {
        await press("filter:exhibition", "detail:exhibit:listen", "close");
        await restored("close all levels and restore page", before);
        await press("detail:listen", "choices:listen");
        check("fresh choices after closing", (await state()).actions, choices.actions);
        await press("close");
        await list("reopen without side effects", added);
      } else {
        await preview("tea", back);
        await press("filter:exhibition");
        check("filter active", (await state()).filters, ["filter:exhibition"]);
        await preview("visit", back);
        await press(back);
        await restored("pool to choices", choices);
        await press(back);
        await restored("choices to original detail", detail);
        await press(scenario === "history" ? back : "close");
        await restored("original list and scroll", before);
        await press("options", "undo");
        await list("browsing adds no undo entry", original);
      }
    }
  } catch (e) {
    test.failures.push(e.stack);
    test.last = await state().catch(() => null);
  } finally {
    await page.close();
    console.log(
      viewport.width,
      scenario,
      test.checks.length,
      test.failures.length ? test.failures.map((msg) => msg.split("\n")[0]) : "PASS",
    );
  }
}

try {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1024, height: 768 },
  ]) {
    for (const scenario of ["back", "history", "close", "replace"]) {
      await run(viewport, scenario);
    }
  }
  report.ok =
    report.tests.every((t) => !t.failures.length) && !report.errors.length && !report.requests.length;
  if (!report.ok) process.exitCode = 1;
} finally {
  await close();
  if (!report.ok) console.error(JSON.stringify(report, null, 2));
}
