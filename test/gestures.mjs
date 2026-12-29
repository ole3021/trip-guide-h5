import { launch } from "./harness.mjs";
import assert from "node:assert/strict";
const { origin, close, browser } = await launch();
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    hasTouch: true,
    isMobile: true,
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.goto(origin);
  const press = async (id) =>
    page
      .locator('[data-action="' + id + '"]:visible')
      .last()
      .tap();
  const box = (selector) => page.locator(selector).boundingBox();
  const motion = async (fromX, fromY, toX, toY) => {
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 12 });
    await page.mouse.up();
  };
  const list = () => page.locator("[data-row]").evaluateAll((els) => els.map((el) => el.dataset.row));
  const initial = await list();
  const target = await box("[data-row=listen]");
  const y = target.y + target.height / 2;
  await motion(275, y, 139, y);
  await page.locator('#overlay[data-kind="choices"]').waitFor();
  assert.deepEqual(await list(), initial);
  await press("detail:tea:listen");
  const detail = await box(".story .heading");
  await motion(270, detail.y + 10, 119, detail.y + 10);
  assert.match(await page.locator(".story .heading").innerText(), /看展/);
  await press("close");
  assert.deepEqual(await list(), initial);
  await press("options");
  await press("edit");
  const grip = await box('[data-action="grip:visit"]'),
    end = await box("[data-row=afternoon]");
  await motion(grip.x + 18, grip.y + 18, grip.x + 16, end.y + end.height * 0.82);
  assert.deepEqual(await list(), ["listen", "afternoon", "visit"]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  assert.deepEqual(await list(), initial);
  await press("detail:visit");
  const head = await box(".modhead");
  await motion(180, head.y + 12, 180, head.y + 111);
  await page.locator("#overlay").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log("Pointer preview, carousel, drag, keyboard undo and sheet dismiss passed");
  if (browser.browserType().name() === "chromium") {
    // Mouse drags cannot catch the browser taking over a swipe to scroll.
    const session = await page.context().newCDPSession(page);
    const touch = (type, x) => session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
    await touch("touchStart", 126);
    for (let x = 136; x < 260; x += 10) await touch("touchMove", x);
    await touch("touchEnd");
    await page.locator('#overlay[data-kind="choices"]').waitFor();
    assert.deepEqual(await list(), initial);
    await press("close");
    assert.deepEqual(errors, []);
    console.log("Touch swipe opens choices without committing a change");
  }
} finally {
  await close();
}
