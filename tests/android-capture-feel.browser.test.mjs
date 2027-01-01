// The wired panel as it looks and feels: its size, motion, haptics and what may float over it. The rest of the wired
// panel is in android-capture-app.browser.test.mjs.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { playwrightRoot } from "./playwright-resolve.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid, openTab, toMoney } from "./helpers/android-page.mjs";
import { existingUser } from "./helpers/existing-user.mjs";
import { serve } from "./helpers/static-server.mjs";
import { skip, INIT, app, sheet, settle, opened, closed, plus, back, save, closePanel, behind, reload } from "./helpers/capture-app.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

// The first-run hint of the Today cards floats above everything (z-index 12000) until dismissed. It is left up here
// on purpose: a new install has it, and it lay over the keys 4 to 9.
const hintUp = `${INIT} localStorage.removeItem("life-ledger-today-cards-onboarding-dismissed");`;

// The controls under the selector whose centre has something else painted on top, by the page's own hit test. An open
// sheet makes the rest of the page inert, and an inert element is passed over by the test although it is seen: so inert
// is lifted while asking.
const covered = (page, selector) => page.evaluate(found => {
  const inert = [...document.querySelectorAll("[inert]")];
  for (const node of inert) node.inert = false;
  const hidden = [...document.querySelectorAll(found)].filter(node => {
    const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    return y < innerHeight && !node.contains(document.elementFromPoint(x, y));
  }).map(node => node.dataset.moneyKey || node.textContent);
  for (const node of inert) node.inert = true;
  return hidden;
}, selector);

for (const reducedMotion of [true, false]) {
  test(`R28: with reduced motion ${reducedMotion ? "on the panel does not travel" : "off it slides in"}`, { skip }, app(async page => {
    await page.evaluate(() => {
      window.__moves = 0;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (this.matches?.(".ll-money-sheet") && /translate/.test(JSON.stringify(frames))) window.__moves += 1;
        return animate.call(this, frames, options);
      };
    });
    await plus(page);
    await closePanel(page);
    assert.equal(await page.evaluate(() => window.__moves > 0), !reducedMotion);
  }, { display: { reducedMotion } }));
}

test("R33: one keypad key, one haptic call", { skip }, app(async page => {
  await plus(page);
  await page.evaluate(() => { window.__calls = []; });
  await page.locator(".ll-keypad button").filter({ hasText: /^5$/ }).click();
  await page.waitForTimeout(100);
  assert.deepEqual(await page.evaluate(() => window.__calls.filter(call => call[0] === "android_haptic")), [["android_haptic", "KEYBOARD_TAP"]]);
}));

for (const [width, height, display] of [[412, 915], [360, 800, { fontScale: "large" }]]) {
  test(`the panel fills the screen at ${width}x${height}`, { skip }, app(async page => {
    await plus(page);
    const found = await page.evaluate(() => {
      const box = node => node.getBoundingClientRect();
      const keys = [...document.querySelectorAll(".ll-money-sheet .kit-key")].map(box);
      return { top: box(document.querySelector(".ll-money-sheet")).top, smallest: Math.min(...keys.map(key => key.height)), lowest: Math.max(...keys.map(key => key.bottom)) };
    });
    // Screen 06 (412x915): the top edge 88px under the status bar, keys about 98px high.
    assert.equal(Math.round(found.top), 88);
    assert.ok(found.smallest >= (display ? 48 : 80), `keys ${found.smallest}`);
    assert.ok(found.lowest <= height, `save key ${found.lowest}`);
  }, { width, height, display }));
}

test("“+” shrinks the page behind without moving the bar or the scroll, and leaves nothing behind", { skip }, app(async page => {
  await page.evaluate(() => window.scrollTo(0, 300));
  const before = await behind(page);
  assert.equal(before.scroll, 300);
  await plus(page);
  const during = await behind(page);
  for (const part of during.parts) assert.match(part.scale, /^matrix\(0\.96, 0, 0, 0\.96,/);
  assert.deepEqual([during.scroll, during.container], [300, "none"]);
  // The bar stays at the foot of the screen, 4% towards its middle.
  const [, top, , height] = during.parts[2].box;
  assert.ok(Math.abs(top + height - (915 / 2) * 1.96) <= 1, `bar bottom ${top + height}`);
  await closePanel(page);
  await settle(page);
  assert.deepEqual(await behind(page), before);
  // Not for the other ways in.
  await openTab(page, "ledger");
  await page.locator("#ledgerView [data-money-add]").click();
  await opened(page);
  assert.deepEqual((await behind(page)).parts.map(part => part.scale), ["none", "none", "none"]);
}));

test("with reduced motion the page behind stays", { skip }, app(async page => {
  await plus(page);
  assert.deepEqual((await behind(page)).parts.map(part => [part.scale, part.inline]), [["none", ""], ["none", ""], ["none", ""]]);
}, { display: { reducedMotion: true } }));

// The motion table (SPEC e) gives the panel three haptics: "+", a keypad key, a booked entry. The save key is a key,
// then books. Choosing a category, a side, a section or a picker has none.
test("each thing done in the panel sends the haptic of the motion table, once", { skip }, app(async page => {
  const sent = async act => {
    await page.evaluate(() => { window.__calls = []; });
    await act();
    await page.waitForTimeout(150);
    return page.evaluate(() => window.__calls.filter(call => call[0] === "android_haptic").map(call => call[1]));
  };
  const key = code => sent(() => page.locator(`[data-money-key="${code}"]`).click());
  assert.deepEqual(await sent(() => plus(page)), ["CONTEXT_CLICK"], "+");
  for (const code of ["7", "00", ".", "+", "-", "back"]) assert.deepEqual(await key(code), ["KEYBOARD_TAP"], code);
  const quiet = [
    ["a category chip", () => page.locator(".ll-money-chips").getByRole("button", { name: "交通" }).click()],
    ["the category picker", () => page.locator("[data-money-category]").click()],
    ["a picked category", async () => { await page.locator("[data-money-categories] .kit-row").first().click(); await page.locator(".ll-picker-sheet").waitFor({ state: "detached" }); }],
    ["the date picker", () => page.getByRole("button", { name: /^日期 / }).click()],
    ["Back", async () => { await back(page); await page.locator(".ll-picker-sheet").waitFor({ state: "detached" }); }],
    ["income", () => page.getByRole("tab", { name: "收入" }).click()],
    ["the mood section", () => page.getByRole("tab", { name: "心情与习惯" }).click()],
    ["the money section", () => page.getByRole("tab", { name: "记一笔 €" }).click()],
    ["a typed digit", () => page.keyboard.type("1")],
  ];
  for (const [what, act] of quiet) assert.deepEqual(await sent(act), [], what);
  assert.deepEqual(await sent(async () => { await save(page); await closed(page); }), ["KEYBOARD_TAP", "CONFIRM"], "the save key");
  await page.keyboard.press("m"); // with the focus on the panel: after a tap on a section it stays there, and Enter is its
  await opened(page);
  await page.keyboard.type("3");
  assert.deepEqual(await sent(async () => { await page.keyboard.press("Enter"); await closed(page); }), ["CONFIRM"], "Enter");
}));

// Headless Chromium hides scrollbars unless told not to. Screen 06 shows none under the chips; WebViews before 121
// know neither scrollbar-width nor scrollbar-color, so that is also checked with both taken away.
test("the category chips scroll sideways without a scrollbar, on old WebViews too", { skip }, async () => {
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  const server = await serve(androidDist);
  const browser = await chromium.launch({ headless: true, channel: "chromium", ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    await context.addInitScript(nativeBridge);
    await existingUser(context);
    const page = await context.newPage();
    await page.goto(server.url);
    await page.locator(".ll-android-nav .kit-add").click();
    await page.locator(".ll-money-sheet").waitFor();
    await toMoney(page);
    await page.locator(".ll-money-chips").waitFor();
    const taken = () => page.locator(".ll-money-chips").evaluate(node => [node.offsetHeight - node.clientHeight, node.scrollWidth > node.clientWidth]);
    assert.deepEqual(await taken(), [0, true]);
    await page.addStyleTag({ content: "* { scrollbar-width: auto !important; scrollbar-color: auto !important; }" });
    assert.deepEqual(await taken(), [0, true], "as an old WebView reads it");
  } finally {
    await browser.close();
    server.close();
  }
});

for (const [width, height] of [[412, 915], [360, 640]]) {
  test(`the first-run hint never lies over the panel or a picker, and is still there afterwards (${width}x${height})`, { skip }, () => onAndroid(async page => {
    const hint = page.locator(".tc-onboard-hint");
    await hint.waitFor();
    await page.locator(".ll-android-nav .kit-add").click();
    await opened(page);
    await toMoney(page);
    assert.equal(await page.locator(".ll-money-sheet [data-money-key]").count(), 15);
    assert.deepEqual(await covered(page, ".ll-money-sheet [data-money-key], .ll-money-sheet [data-money-save]"), []);
    await page.locator(".ll-money-category").click();
    await page.locator(".ll-picker-sheet .kit-row").first().waitFor();
    await settle(page);
    assert.deepEqual(await covered(page, ".ll-picker-sheet .kit-row"), []);
    await page.evaluate(() => window.pressBack());
    await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
    await page.evaluate(() => window.pressBack());
    await closed(page);
    await hint.waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("life-ledger-today-cards-onboarding-dismissed")), null, "not taken as read");
  }, { width, height, init: hintUp }));
}

// August and May 2027 have six week rows, July, June, April and March five, February four. The month buttons stay where
// they are through all. The 30th is in August's sixth row and is not the day already picked.
for (const [width, height] of [[412, 915], [360, 640], [640, 360]]) {
  test(`the calendar keeps its month buttons in place, and the sixth row can be pressed (${width}x${height})`, { skip }, app(async page => {
    await page.clock.setFixedTime(new Date("2027-08-31T12:00:00"));
    await reload(page);
    await plus(page);
    const date = page.getByRole("button", { name: /^日期 / });
    assert.equal(await date.textContent(), "8月31日 ▾");
    await date.click();
    await page.locator(".ll-calendar").waitFor();
    await settle(page);
    const steps = page.locator(".ll-calendar-step");
    const places = async () => [await steps.nth(0).boundingBox(), await steps.nth(1).boundingBox()];
    const first = await places();
    for (const [step, month] of [[0, 7], [0, 6], [0, 5], [0, 4], [0, 3], [0, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7], [1, 8]]) {
      await steps.nth(step).click();
      await page.locator(`.ll-calendar [data-date="2027-0${month}-01"]`).waitFor();
      assert.deepEqual(await places(), first, `month ${month}`);
    }
    const sheetBox = await page.locator(".ll-picker-sheet").boundingBox();
    await page.mouse.move(width / 2, Math.min(height - 4, sheetBox.y + sheetBox.height / 2));
    await page.mouse.wheel(0, 1000);
    await page.waitForTimeout(200);
    const day = page.locator('.ll-calendar [data-date="2027-08-30"]');
    const last = await day.boundingBox();
    assert.ok(last.y + last.height <= height, `last row ${last.y + last.height}`);
    const x = last.x + last.width / 2, y = last.y + last.height / 2;
    assert.ok(await day.evaluate((node, [px, py]) => node.contains(document.elementFromPoint(px, py)), [x, y]), "nothing covers the day");
    await page.touchscreen.tap(x, y);
    await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
    assert.equal(await date.textContent(), "8月30日 ▾");
  }, { width, height }));
}
