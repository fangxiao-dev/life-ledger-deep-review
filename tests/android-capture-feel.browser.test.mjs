// The wired panel as it looks and feels: its size, motion, haptics, what may float over it, and one touch counting once
// (ui/android/one-click.js). The rest of the wired panel is in android-capture-app.browser.test.mjs.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { playwrightRoot } from "./playwright-resolve.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid, openTab } from "./helpers/android-page.mjs";
import { fingers, lateClicks, touches } from "./helpers/late-click.mjs";
import { existingUser } from "./helpers/existing-user.mjs";
import { serve } from "./helpers/static-server.mjs";
import { skip, INIT, app, sheet, settle, opened, closed, plus, back, save, chip, closePanel, reads, behind, pause, shows } from "./helpers/capture-app.mjs";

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

// One touch, one click (ui/android/one-click.js): on Android 9 the system's click comes after the library has already
// clicked for the lifted finger. See helpers/late-click.mjs for how that is made here.
const nine = run => () => onAndroid(async page => {
  await plus(page);
  const hand = await fingers(page);
  await run(page, hand, digit => page.locator(`.ll-money-sheet [data-money-key="${digit}"]`));
}, { init: `${INIT} (${lateClicks})();` });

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
  await plus(page);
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

test("Android 9: a late system click does not press the key again", { skip }, nine(async (page, hand, key) => {
  await key("4").tap();
  await shows(page, "4");
  const click = await hand.tap(key("5"));
  await shows(page, "45"); // the library's own click, the finger's only one so far
  await click();
  await shows(page, "45");
}));

test("Android 9: a long press gets the library's click and no other", { skip }, nine(async (page, hand, key) => {
  const lift = await hand.press(key("4"));
  await page.waitForTimeout(600);
  await lift(); // no system click ever
  await shows(page, "4");
}));

test("clicks with no touch behind them count: the keyboard, a screen reader, the program", { skip }, nine(async (page, hand, key) => {
  await key("4").focus();
  await page.keyboard.press("Enter");
  await shows(page, "4");
  await key("5").evaluate(node => node.click());
  await key("5").evaluate(node => node.click());
  await shows(page, "455");
  await key("6").tap();
  await key("6").evaluate(node => node.click()); // also right after a tap on the same key
  await shows(page, "45566");
}));

test("Android 9: a second tap right after the library's click counts", { skip }, nine(async (page, hand, key) => {
  const first = await hand.tap(key("4"));
  await page.waitForTimeout(130);
  await key("4").tap();
  await shows(page, "44");
  await first();
  await shows(page, "44");
}));

for (const [when, order] of [["after the second lift", "lifted"], ["while the second finger is down", "down"]]) {
  test(`Android 9: two quick taps, the first system click ${when}: each counts once`, { skip }, nine(async (page, hand, key) => {
    const first = await hand.tap(key("4"));
    await page.waitForTimeout(150);
    const lift = await hand.press(key("5"));
    if (order === "down") await first();
    const second = await lift();
    if (order === "lifted") await first();
    await pause(page);
    await second();
    await shows(page, "45");
  }));
}

test("Android 9: the next key down before the library has clicked for the last one, both system clicks late", { skip }, nine(async (page, hand, key) => {
  const first = await hand.tap(key("4"));
  await page.waitForTimeout(20);
  const second = await hand.tap(key("5"));
  await pause(page);
  await first();
  await second();
  await shows(page, "45");
}));

test("Android 9: a finger that slid from one key to another, then a late tap on that one", { skip }, nine(async (page, hand, key) => {
  const real = await touches(page);
  const [four, five] = [await real.centre(key("4"), 0), await real.centre(key("5"), 0)];
  await real.down(four);
  await real.move(five);
  await real.up();
  await shows(page, "4");
  const click = await hand.tap(key("5"));
  await pause(page);
  await click();
  await shows(page, "45");
}));

test("Android 9: after two thumbs together, the next late tap counts once", { skip }, nine(async (page, hand, key) => {
  const real = await touches(page);
  const [four, five] = [await real.centre(key("4"), 0), await real.centre(key("5"), 1)];
  await real.down(four);
  await real.down(four, five);
  await page.waitForTimeout(30);
  await real.up(four);
  await real.up();
  await shows(page, "45");
  const click = await hand.tap(key("5"));
  await pause(page);
  await click();
  await shows(page, "455");
}));

// The same on a control that waits for the release (a category chip): a touch that slid off it leaves nothing behind
// to take the next tap's click for its own.
test("Android 9: an earlier touch that got no click does not take the next one's", { skip }, nine(async (page, hand) => {
  const real = await touches(page);
  const chips = page.locator(".ll-money-chips .kit-pill");
  // Slid leftwards: a rightward swipe on this row, at its start, is history "back" to the desktop browser.
  const [second, first] = [await real.centre(chips.nth(0), 0), await real.centre(chips.nth(1), 0)];
  await real.down(first);
  await real.move(second);
  await real.up();
  await pause(page);
  const click = await hand.tap(chips.nth(0));
  await pause(page);
  await page.evaluate(() => {
    window.__heard = 0;
    document.querySelector(".ll-money-chips").addEventListener("click", () => { window.__heard += 1; });
  });
  await click();
  await pause(page);
  assert.deepEqual([await page.evaluate(() => window.__heard), await chips.nth(0).getAttribute("aria-pressed")], [0, "true"]);
}));
