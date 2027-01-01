// The mood and habits section wired into the Android product (TKT-31): its draft beside the money form's, what is
// written, and Back. Changing the date is in android-capture-mood-date.browser.test.mjs.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { openTab, toMoney } from "./helpers/android-page.mjs";
import { readDraft } from "./helpers/android-drafts.mjs";
import { skip, sheet, closed, back, closePanel, amount, settle } from "./helpers/capture-app.mjs";
import { TODAY, day, write, record, mood, plusMood, restart, card, habitButton, note, submit, dialog, reason, shown } from "./helpers/capture-mood.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

const tab = (page, key) => page.locator(`.ll-money-sheet [role=tab][data-key="${key}"]`);
const calls = (page, kind) => page.evaluate(k => window.__calls.filter(call => call[0] === "android_haptic" && call[1] === k).length, kind);
const drafts = async page => [(await readDraft(page, "capture"))?.values ?? null, (await readDraft(page, "money"))?.values ?? null];

test("“+” shows the day's habits and ticks; nothing to write, nothing to press, no photo control", { skip }, mood(async page => {
  await openTab(page, "ledger");
  await plusMood(page);
  assert.equal(await tab(page, "mood").getAttribute("aria-selected"), "true");
  assert.deepEqual(await shown(page), ["", ["Habit 1"], "原文"]);
  assert.equal(await page.locator(".ll-habit").count(), 2);
  assert.match(await page.locator(".ll-mood").textContent(), /今日已完成 1 \/ 2/);
  assert.equal(await page.locator(".ll-photos, .ll-mood input[type=file]").count(), 0);
  assert.equal(await submit(page).isDisabled(), true);
  await note(page).fill("原文 2");
  assert.equal(await submit(page).isDisabled(), false);
  await note(page).fill("原文");
  assert.equal(await submit(page).isDisabled(), true, "back to the record");
  assert.equal(await readDraft(page, "capture"), null);
  // The switch is another one in each section: a keyboard stays on it.
  await tab(page, "mood").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.locator(".ll-money").waitFor();
  await page.waitForFunction(() => document.activeElement?.dataset.key === "money");
}, { logs: { [TODAY]: day({ completed: ["h1"], note: "原文" }) } }));

test("R10: the mood draft and the money draft survive Back and a reload and never cover each other", { skip }, mood(async page => {
  await plusMood(page);
  await card(page, "good").click();
  await habitButton(page, "Habit 2").click();
  await note(page).fill("条目");
  assert.equal(await readDraft(page, "money"), null, "the money form is not read until it is shown");
  await toMoney(page);
  await page.keyboard.type("42");
  await tab(page, "mood").click();
  assert.deepEqual(await shown(page), ["good", ["Habit 2"], "条目"]);
  await closePanel(page);
  await restart(page);
  assert.deepEqual(await shown(page), ["good", ["Habit 2"], "条目"]);
  assert.match(await page.locator(".ll-mood-draft").textContent(), /已恢复草稿/);
  await toMoney(page);
  assert.equal(await amount(page), "42");
  const [moodDraft, moneyDraft] = await drafts(page);
  assert.deepEqual([moodDraft, moneyDraft.expression], [{ mood: "很好", note: "条目", habits: { h2: true } }, "42"]);
}));

test("R32: only what was touched is written, once; Today and the draft follow", { skip }, mood(async page => {
  await plusMood(page);
  await card(page, "low").click();
  await habitButton(page, "Habit 2").click();
  // Written elsewhere while the panel is open: a tick and the note, neither touched here.
  await write(page, { [TODAY]: day({ completed: ["h1"], moodReason: "原因", note: "别处" }) });
  await page.evaluate(() => { window.__calls = []; });
  await submit(page).evaluate(button => { button.click(); button.click(); });
  await closed(page);
  assert.deepEqual(await record(page), day({ completed: ["h1", "h2"], mood: "低落", moodReason: "原因", note: "别处" }));
  assert.equal(await calls(page, "CONFIRM"), 1);
  await page.getByText("已记录").first().waitFor();
  assert.equal(await readDraft(page, "capture"), null);
  await page.waitForFunction(() => document.querySelector('#todayView [data-mood="低落"]')?.matches(".active, .selected, [aria-pressed=true]"));
}, { logs: { [TODAY]: day({ moodReason: "原因" }) } }));

test("R11: a write that fails keeps the panel and the draft and takes the change back; a slow one says so", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("条目");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(() => { window.__fail = 1; });
  await submit(page).click();
  await page.locator(".ll-mood-error").waitFor();
  assert.match(await page.locator(".ll-mood-error").textContent(), /没有存上/);
  assert.equal(await record(page), null);
  assert.deepEqual((await readDraft(page, "capture")).values, { note: "条目" });
  await page.evaluate(() => { window.__hold = true; });
  await submit(page).click();
  await page.getByText("仍在保存").waitFor();
  assert.deepEqual([await submit(page).isDisabled(), await note(page).isDisabled()], [true, true]);
  await closePanel(page);
  await page.locator(".ll-android-nav .kit-add").click();
  await page.getByText("仍在保存").waitFor();
  await page.evaluate(() => { window.__hold = false; });
  await closed(page);
  assert.equal((await record(page)).note, "条目");
  assert.equal(await readDraft(page, "capture"), null);
}));

test("a text changed elsewhere is asked about; Back cancels and writes nothing", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("我的");
  await write(page, { [TODAY]: day({ mood: "很好", note: "别处" }) });
  await submit(page).click();
  assert.match(await dialog(page).textContent(), /这一天已有内容.*现在的随记是：“别处”/);
  await settle(page);
  await page.evaluate(() => window.pressBack());
  await dialog(page).waitFor({ state: "detached" });
  assert.deepEqual([await sheet(page).count(), (await record(page)).note, await note(page).inputValue()], [1, "别处", "我的"]);
  // Now the reason as well.
  await reason(page, "我的原因");
  await write(page, { [TODAY]: day({ mood: "很好", moodReason: "别处原因", note: "别处" }) });
  await submit(page).click();
  assert.match(await dialog(page).textContent(), /别处原因.*别处/);
  await dialog(page).locator("[data-kit=ok]").click();
  await closed(page);
  assert.deepEqual(await record(page), day({ mood: "很好", moodReason: "我的原因", note: "我的" }));
}));

test("Back takes one layer at a time: the reason, the calendar, the panel", { skip }, mood(async page => {
  await plusMood(page);
  await card(page, "calm").click();
  for (const [open, layer] of [[".ll-mood-reason", ".ll-mood-sub"], [".ll-mood-head button", ".ll-picker-sheet"]]) {
    await page.locator(open).click();
    await page.locator(layer).waitFor();
    await settle(page);
    await back(page);
    await page.locator(layer).waitFor({ state: "detached" });
    assert.equal(await sheet(page).count(), 1);
  }
  await closePanel(page);
}));

// The next read of the mood draft fails.
const failRead = page => page.evaluate(() => {
  const get = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (...args) {
    const request = get.apply(this, args);
    if (this.name === "drafts" && String(args[0]).endsWith("-capture")) { this.transaction.abort(); IDBObjectStore.prototype.get = get; }
    return request;
  };
});

test("a draft that is not read: retry, or enter without one, which leaves the stored draft alone", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("旧草稿");
  await closePanel(page);
  await failRead(page);
  await plusMood(page);
  await page.getByText("上次的草稿没读出来").waitFor();
  assert.deepEqual([await note(page).isDisabled(), await card(page, "good").isDisabled(), await submit(page).isDisabled()], [true, true, true]);
  await page.locator("[data-mood-retry]").click();
  await page.waitForFunction(() => document.querySelector(".ll-mood-note textarea").value === "旧草稿");
  await closePanel(page);
  await failRead(page);
  await plusMood(page);
  await page.locator("[data-mood-direct]").click();
  await page.getByText("关掉就不保留").waitFor();
  await card(page, "good").click();
  await submit(page).click();
  await closed(page);
  assert.equal((await record(page)).mood, "很好");
  assert.deepEqual((await readDraft(page, "capture")).values, { note: "旧草稿" });
}));
