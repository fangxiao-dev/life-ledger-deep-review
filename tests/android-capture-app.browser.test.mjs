// The capture panel wired into the Android product (android-dist, a faked native bridge). The panel's own layout and
// keys are in android-capture.browser.test.mjs, the comparison with the old sheet in android-capture-parity.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid, openTab } from "./helpers/android-page.mjs";
import { putDraft, readDraft } from "./helpers/android-drafts.mjs";
import { fingers, lateClicks, touches } from "./helpers/late-click.mjs";
import { existingUser } from "./helpers/existing-user.mjs";
import { serve } from "./helpers/static-server.mjs";

const skip = !hasPlaywright;
before(async () => { if (!skip) await assertAndroidDistFresh(); });

// Records every native call, answers the clipboard from window.__clipboard, and notes any old entry sheet opening.
function probes() {
  window.__calls = [];
  const invoke = window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke = async (command, args) => {
    window.__calls.push([command, args?.kind]);
    return command === "android_clipboard_text" ? { text: window.__clipboard ?? "" } : invoke(command, args);
  };
  window.__oldSheets = 0;
  new MutationObserver(() => {
    if (document.querySelector("#moneySheetRoot.money-open form input[name=amount], .today-ledger-sheet.is-open")) window.__oldSheets += 1;
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
}
// window.__fail = n aborts the next n record writes; __hold keeps one unfinished until it is false (or "abort").
function disk() {
  window.__fail = 0;
  window.__hold = false;
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (window.__fail > 0) { window.__fail -= 1; this.transaction.abort(); return undefined; }
    const request = put.apply(this, args);
    const store = this;
    const keep = () => {
      if (window.__hold === "abort") store.transaction.abort();
      else if (window.__hold) store.get("none").onsuccess = keep;
    };
    keep();
    return request;
  };
}
const INIT = `(${nativeBridge})(); (${probes})(); (${disk})();`;

const app = (run, { display, ...options } = {}) => () => onAndroid(async (page, extra) => {
  await page.clock.setFixedTime(new Date("2026-11-25T12:00:00"));
  if (display) await page.evaluate(value => localStorage.setItem("life-ledger-android-display-v1", value), JSON.stringify(display));
  await reload(page);
  await run(page, extra);
}, { init: INIT, ...options });
// Not the helper's ready(): it waits for habit cards, and the fixed clock is before the day the fixture's habits start.
const reload = async page => {
  await page.reload();
  await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && document.querySelector(".ll-android-nav .kit-add"));
};

const sheet = page => page.locator(".ll-money-sheet");
const settle = page => page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
async function opened(page) { await sheet(page).waitFor(); await settle(page); }
const closed = page => sheet(page).waitFor({ state: "detached" });
async function plus(page) { await page.locator(".ll-android-nav .kit-add").click(); await opened(page); }
const back = async page => { await page.waitForFunction(() => window.backListeners() === 1); return page.evaluate(() => window.pressBack()); };
const amount = page => page.locator(".ll-money-number").textContent();
const note = page => page.locator(".ll-money-note input");
const save = page => page.locator(".kit-key-confirm").click();
const entries = page => page.evaluate(() => (window.LifeLedgerData.read().ledger?.transactions || []).map(entry => entry.amountMinor));
const stored = async page => page.evaluate(async () => {
  await window.LifeLedgerStateStore.flush();
  return (JSON.parse(window.LifeLedgerStateStore.getItem("life-ledger-v1")).ledger?.transactions || []).length;
});
const draft = page => readDraft(page);
const hapticCalls = (page, kind) => page.evaluate(k => window.__calls.filter(call => call[0] === "android_haptic" && call[1] === k).length, kind);
const chip = page => page.locator(".ll-money-chips [data-selected]").textContent();
async function closePanel(page) { await back(page); await closed(page); }

test("R13: every old entry point opens this panel, and no old entry sheet", { skip }, app(async page => {
  const opens = async (how, act) => {
    await act();
    await opened(page);
    assert.equal(await page.getByRole("tab", { name: "记一笔 €" }).getAttribute("aria-selected"), "true", how);
    await closePanel(page);
  };
  await opens("plus", () => page.locator(".ll-android-nav .kit-add").click());
  await openTab(page, "ledger");
  await opens("money page button", () => page.locator("#ledgerView [data-money-add]").click());
  await opens("N", () => page.keyboard.press("n"));
  await opens("M", () => page.keyboard.press("m"));
  await openTab(page, "today");
  await page.evaluate(() => window.LifeLedgerTodayCards.show("spending"));
  await opens("today spending card", () => page.locator('[data-card="spending"] .tc-card-hit').click({ position: { x: 60, y: 16 } }));
  assert.equal(await page.evaluate(() => window.__oldSheets), 0);
  // With the panel open the shortcuts do nothing: no tab change behind it.
  await plus(page);
  await page.keyboard.press("m");
  await page.keyboard.press("n");
  assert.equal(await page.evaluate(() => document.body.dataset.activeView), "today");
}));

test("R13: a category picked by hand stays when the note changes; a guessed one follows it", { skip }, app(async page => {
  await plus(page);
  await note(page).fill("Rewe");
  assert.equal(await chip(page), "超市买菜");
  await note(page).fill("Netflix");
  assert.equal(await page.locator(".ll-money-category").textContent(), "自动归类订阅 ▾");
  await page.locator(".ll-money-chips").getByRole("button", { name: "交通" }).click();
  await note(page).fill("Rewe");
  assert.equal(await chip(page), "交通");
}));

test("the mood section points to Today; focus opens the focus page", { skip }, app(async page => {
  await openTab(page, "ledger");
  await plus(page);
  await page.getByRole("tab", { name: "心情与习惯" }).click();
  await page.getByRole("button", { name: "去今日页记心情" }).click();
  await closed(page);
  await page.waitForFunction(() => document.body.dataset.activeView === "today");
  assert.ok(await page.locator("#todayView .mood-card").isVisible());
  await plus(page);
  await page.getByRole("tab", { name: "专注计时" }).click();
  await closed(page);
  await page.waitForFunction(() => window.LifeLedgerDailyTool.page() === "focus");
}));

test("R6: past midnight today moves on and the open draft keeps its date", { skip }, app(async page => {
  await page.clock.setFixedTime(new Date("2026-11-25T23:59:00"));
  await plus(page);
  await page.keyboard.type("5");
  const date = page.getByRole("button", { name: /^日期 / });
  assert.equal(await date.textContent(), "11月25日 ▾");
  await page.clock.setFixedTime(new Date("2026-11-26T00:01:00"));
  await page.keyboard.type("1");
  assert.equal(await date.textContent(), "11月25日 ▾");
  await date.click();
  assert.equal(await page.locator('.ll-picker-sheet [data-date="2026-11-26"]').isDisabled(), false, "today is the 26th now");
  await back(page);
  await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  await closePanel(page);
  await plus(page);
  assert.match(await page.locator(".ll-money-draft").textContent(), /11月25日/);
  assert.equal(await date.textContent(), "11月25日 ▾");
  await page.getByRole("button", { name: "改为今天" }).click();
  assert.equal(await date.textContent(), "11月26日 ▾");
}));

test("R10: the draft survives Back and a reload, is cleared by saving, and never books twice", { skip }, app(async page => {
  await putDraft(page, "capture", { values: "other draft" });
  await plus(page);
  await page.keyboard.type("23");
  await note(page).fill("Notiz 1");
  await closePanel(page);
  await plus(page);
  assert.deepEqual([await amount(page), await note(page).inputValue()], ["23", "Notiz 1"]);
  await reload(page);
  await plus(page);
  assert.deepEqual([await amount(page), await note(page).inputValue()], ["23", "Notiz 1"]);
  const exported = await page.evaluate(() => JSON.stringify(window.LifeLedgerCore.backup.createBackup("all", { state: window.LifeLedgerData.read(), storage: localStorage, suffix: "" })));
  assert.ok(!exported.includes("Notiz 1"), "a draft is not exported");
  // Killed after the entry reached the disk and before its draft was cleared.
  await page.evaluate(() => {
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (...args) { return this.name === "drafts" ? this.count() : remove.apply(this, args); };
  });
  await save(page);
  await closed(page);
  assert.equal(await stored(page), 1);
  assert.ok(await draft(page), "the draft is still there");
  await reload(page);
  await plus(page);
  assert.deepEqual([await amount(page), await note(page).inputValue()], ["0", ""]);
  await page.keyboard.type("7");
  await save(page);
  await closed(page);
  assert.deepEqual(await entries(page), [-2300, -700]);
  assert.equal(await draft(page), null);
  assert.deepEqual(await readDraft(page, "capture"), { values: "other draft" });
}));

test("R11: a failed write keeps the panel and the draft and takes the entry back; retrying books it once", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("9");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(() => { window.__fail = 1; });
  await save(page);
  await page.locator(".ll-money-error").waitFor();
  assert.match(await page.locator(".ll-money-error").textContent(), /没有存上/);
  assert.equal(await sheet(page).count(), 1);
  assert.deepEqual(await entries(page), []);
  assert.equal((await draft(page)).values.expression, "9");
  await save(page);
  await closed(page);
  assert.equal(await stored(page), 1);
  assert.equal(await draft(page), null);
}));

test("R14: two taps in one frame book one entry", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("4");
  await page.evaluate(() => { const key = document.querySelector(".kit-key-confirm"); key.click(); key.click(); });
  await closed(page);
  await page.waitForTimeout(300);
  assert.deepEqual(await entries(page), [-400]);
  assert.equal(await hapticCalls(page, "CONFIRM"), 1);
}));

test("a write that does not answer shows “still saving”, cannot be sent again and survives closing", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("6");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(() => { window.__hold = true; });
  await save(page);
  await page.locator(".ll-money-status").waitFor({ timeout: 4000 });
  assert.equal(await page.locator(".ll-keypad button:not([disabled])").count(), 0);
  await page.keyboard.press("Enter");
  await closePanel(page);
  await plus(page);
  assert.equal(await amount(page), "6");
  assert.equal(await page.locator(".ll-money-status").count(), 1);
  assert.equal(await page.locator(".kit-key-confirm").isDisabled(), true);
  await page.evaluate(() => { window.__hold = false; });
  await closed(page);
  assert.deepEqual(await entries(page), [-600]);
  assert.equal(await stored(page), 1);
  assert.equal(await draft(page), null);
}));

test("a slow write that then fails says so and takes the entry back", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("6");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(() => { window.__hold = true; });
  await save(page);
  await page.locator(".ll-money-status").waitFor({ timeout: 4000 });
  await page.evaluate(() => { window.__hold = "abort"; setTimeout(() => { window.__hold = false; }, 200); });
  await page.locator(".ll-money-error").waitFor();
  assert.deepEqual(await entries(page), []);
  assert.equal((await draft(page)).values.expression, "6");
}));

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

test("Back closes one layer at a time: each picker, the paste offer, then the panel", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("3");
  const pickers = [page.locator(".ll-money-category"), page.getByRole("button", { name: /^日期 / }), page.getByRole("button", { name: /^币种 / })];
  for (const trigger of pickers) {
    await trigger.click();
    await page.locator(".ll-picker-sheet").waitFor();
    assert.equal(await back(page), "handled");
    await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
    assert.equal(await sheet(page).count(), 1);
  }
  await longPress(page);
  await page.locator(".ll-money-paste").waitFor();
  await back(page);
  await page.locator(".ll-money-paste").waitFor({ state: "detached" });
  assert.equal(await sheet(page).count(), 1);
  await closePanel(page);
  assert.equal(await page.evaluate(() => document.body.dataset.activeView), "today");
}));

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

async function longPress(page) {
  const box = await page.locator(".ll-money-amount-button").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}
const reads = page => page.evaluate(() => window.__calls.filter(call => call[0] === "android_clipboard_text").length);

test("a long press offers Paste; the clipboard is read only when that is tapped", { skip }, app(async page => {
  await plus(page);
  const offer = page.locator(".ll-money-paste");
  await page.evaluate(() => { window.__clipboard = "1.239"; });
  await longPress(page);
  await offer.waitFor();
  assert.equal(await offer.textContent(), "粘贴");
  assert.equal(await reads(page), 0);
  await offer.click();
  await page.waitForFunction(() => document.querySelector(".ll-money-number").textContent === "1239");
  assert.deepEqual([await reads(page), await offer.count()], [1, 0]);
  // Nothing usable: the amount stays and the panel says so.
  for (const text of ["", "abc"]) {
    await page.evaluate(value => { window.__clipboard = value; }, text);
    await longPress(page);
    await offer.click();
    await page.locator(".ll-money-error").waitFor();
    assert.equal(await amount(page), "1239", text);
  }
  // Anything else takes the offer away, unread.
  await longPress(page);
  await offer.waitFor();
  await note(page).click();
  await offer.waitFor({ state: "detached" });
  assert.equal(await reads(page), 3);
  // A screen reader or a keyboard activates the amount; the hint says what holding it does.
  const button = page.locator(".ll-money-amount-button");
  assert.match(await button.getAttribute("aria-label"), /^金额 € 1239$/);
  assert.equal(await button.evaluate(node => document.getElementById(node.getAttribute("aria-describedby"))?.textContent), "长按可以粘贴金额");
  await button.focus();
  await page.keyboard.press("Enter");
  await offer.waitFor();
  await page.keyboard.press("Escape");
  await offer.waitFor({ state: "detached" });
  assert.equal(await sheet(page).count(), 1, "Escape closed only the offer");
}));

test("a touch long press offers Paste too", { skip }, app(async page => {
  await plus(page);
  await page.evaluate(() => { window.__clipboard = "12,50"; });
  const box = await page.locator(".ll-money-amount-button").boundingBox();
  const session = await page.context().newCDPSession(page);
  const touch = type => session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
  await touch("touchStart");
  await page.waitForTimeout(700);
  await touch("touchEnd");
  await page.waitForTimeout(300);
  await page.locator(".ll-money-paste").tap();
  await page.waitForFunction(() => document.querySelector(".ll-money-number").textContent === "12.50");
}));

test("the spending card starts an entry on the day Today shows; a draft keeps its own; other entries say today", { skip }, app(async page => {
  const date = page.getByRole("button", { name: /^日期 / });
  const select = async day => {
    await page.evaluate(() => window.LifeLedgerTodayCards.show("rhythm"));
    await page.locator(`[data-card="rhythm"] button[data-date="${day}"]`).click();
  };
  const card = async () => {
    await page.evaluate(() => window.LifeLedgerTodayCards.show("spending"));
    await page.locator('[data-card="spending"] .tc-card-hit').click({ position: { x: 60, y: 16 } });
    await opened(page);
  };
  await select("2026-11-20");
  await card();
  assert.equal(await date.textContent(), "11月20日 ▾");
  await closePanel(page);
  await plus(page);
  assert.equal(await date.textContent(), "11月25日 ▾", "nothing was written, and + means today");
  await closePanel(page);
  await card();
  await page.keyboard.type("5");
  await closePanel(page);
  await select("2026-11-18");
  await card();
  assert.equal(await date.textContent(), "11月20日 ▾", "the draft keeps its date");
  assert.match(await page.locator(".ll-money-draft").textContent(), /11月20日/);
  await save(page);
  await closed(page);
  assert.deepEqual(await page.evaluate(() => window.LifeLedgerData.read().ledger.transactions.map(entry => entry.date)), ["2026-11-20"]);
  // Today can show a day to come; an entry cannot be on one.
  await page.locator('[data-card="calendar"] [data-date="2026-11-28"]').first().click();
  await card();
  assert.equal(await date.textContent(), "11月25日 ▾");
}));

// Where the three parts of the page are, and what is set on them.
const behind = page => page.evaluate(() => ({
  parts: [".ll-android-bar", ".main-content", ".ll-android-nav"].map(selector => {
    const node = document.querySelector(`.ll-android > ${selector}`);
    const box = node.getBoundingClientRect();
    return { box: [box.left, box.top, box.width, box.height].map(Math.round), scale: getComputedStyle(node).transform, inline: node.style.cssText };
  }),
  scroll: window.scrollY, container: getComputedStyle(document.querySelector(".ll-android")).transform,
}));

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

test("the selectors the native check drives are there", { skip }, app(async page => {
  await plus(page);
  for (const key of ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "00", ".", "+", "-", "back"]) {
    assert.equal(await page.locator(`[data-money-key="${key}"]`).count(), 1, key);
  }
  for (const name of ["amount", "category", "note", "save"]) assert.equal(await page.locator(`[data-money-${name}]`).count(), 1, name);
  await page.locator("[data-money-category]").click();
  await page.locator("[data-money-categories] .kit-row").first().waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  await longPress(page);
  await page.locator("[data-money-paste]").waitFor();
}));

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

// One touch, one click (ui/android/one-click.js): on Android 9 the system's click comes after the library has already
// clicked for the lifted finger. See helpers/late-click.mjs for how that is made here.
const nine = run => () => onAndroid(async page => {
  await plus(page);
  const hand = await fingers(page);
  await run(page, hand, digit => page.locator(`.ll-money-sheet [data-money-key="${digit}"]`));
}, { init: `${INIT} (${lateClicks})();` });
const pause = page => page.waitForTimeout(250); // past the library's 80 ms
const shows = async (page, digits) => { await pause(page); assert.equal(await amount(page), digits); };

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

