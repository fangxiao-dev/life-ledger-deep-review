// The capture panel wired into the Android product (android-dist, a faked native bridge): entry points, drafts,
// writes, Back and paste. Its looks and touch are in android-capture-feel.browser.test.mjs, its own layout and keys in
// android-capture.browser.test.mjs, the comparison with the old sheet in android-capture-parity.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { openTab } from "./helpers/android-page.mjs";
import { putDraft, readDraft } from "./helpers/android-drafts.mjs";
import { skip, disk, app, reload, sheet, opened, closed, plus, back, amount, save, chip, closePanel, reads, behind, shows } from "./helpers/capture-app.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

const note = page => page.locator(".ll-money-note input");

const entries = page => page.evaluate(() => (window.LifeLedgerData.read().ledger?.transactions || []).map(entry => entry.amountMinor));

const stored = async page => page.evaluate(async () => {
  await window.LifeLedgerStateStore.flush();
  return (JSON.parse(window.LifeLedgerStateStore.getItem("life-ledger-v1")).ledger?.transactions || []).length;
});

const draft = page => readDraft(page);

const hapticCalls = (page, kind) => page.evaluate(k => window.__calls.filter(call => call[0] === "android_haptic" && call[1] === k).length, kind);

async function longPress(page) {
  const box = await page.locator(".ll-money-amount-button").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}

test("R13: every old entry point opens this panel, and no old entry sheet", { skip }, app(async page => {
  const opens = async (how, act, section = "记一笔 €") => {
    await act();
    await opened(page);
    assert.equal(await page.getByRole("tab", { name: section }).getAttribute("aria-selected"), "true", how);
    await closePanel(page);
  };
  await opens("plus", () => page.locator(".ll-android-nav .kit-add").click(), "心情与习惯");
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

test("focus opens the focus page", { skip }, app(async page => {
  await openTab(page, "ledger");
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
  // The form stores the default categories in the background: the failure is for the entry, not for that write.
  await page.waitForFunction(() => window.LifeLedgerData.read().ledger?.categories?.length);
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

test("a write that does not answer shows “still saving”, cannot be sent again and holds the panel until it answers", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("6");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(() => { window.__hold = true; });
  await save(page);
  await page.locator(".ll-money-status").waitFor({ timeout: 4000 });
  assert.equal(await page.locator(".ll-keypad button:not([disabled])").count(), 0);
  await page.keyboard.press("Enter");
  assert.equal(await back(page), "handled");
  await page.waitForTimeout(600); // past an exit animation
  assert.equal(await sheet(page).count(), 1);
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
