// The switch between the panel's sections and what each submit writes (TKT-31): what the section left behind still
// takes, where the keyboard is afterwards, how often the record is written, and the Today page's own controls beside it.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { toMoney } from "./helpers/android-page.mjs";
import { readDraft } from "./helpers/android-drafts.mjs";
import { holdRead, answer, toast } from "./helpers/capture-draft.mjs";
import { skip, sheet, closed, closePanel, opened, amount, reload, settle } from "./helpers/capture-app.mjs";
import { TODAY, day, write, record, mood, plusMood, card, habitButton, note, submit, dialog, reason } from "./helpers/capture-mood.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

const tab = (page, key) => page.locator(`.ll-money-sheet [role=tab][data-key="${key}"]`);
const booked = page => page.evaluate(() => (window.LifeLedgerData.read().ledger?.transactions || []).map(entry => entry.amountMinor));
const toMood = async page => { await tab(page, "mood").click(); await page.locator(".ll-mood").waitFor(); };
// "m" opens the money form directly, so the mood draft is not read yet.
const openMoney = async page => { await page.keyboard.press("m"); await page.locator(".ll-money").waitFor(); await opened(page); };

// Writes of the main record from here on.
const countWrites = page => page.evaluate(() => {
  window.__writes = 0;
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === "kv" && args[1] === "life-ledger-v1") window.__writes += 1;
    return put.apply(this, args);
  };
});
const writes = async page => {
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  return page.evaluate(() => window.__writes);
};

// In one go inside the page: the section left behind is only on screen for the first 400 ms of the other's read.
const switchAndPress = (page, key, button, field) => page.evaluate(async ([to, press, other]) => {
  document.querySelector(`.ll-money-sheet [role=tab][data-key="${to}"]`).click();
  await new Promise(resolve => setTimeout(resolve));
  const node = document.querySelector(press), rest = document.querySelector(other);
  const seen = [node.disabled, rest.disabled || rest.inert];
  node.click();
  return seen;
}, [key, button, field]);

test("save-during-switch: the money form left behind takes neither input nor save", { skip }, mood(async page => {
  await openMoney(page);
  await page.keyboard.type("42");
  await page.evaluate(holdRead, "capture");
  assert.deepEqual(await switchAndPress(page, "mood", "[data-money-save]", ".ll-money-info"), [true, true]);
  await page.keyboard.press("5");
  await answer(page);
  await page.locator(".ll-mood").waitFor();
  assert.deepEqual([await booked(page), (await readDraft(page)).values.expression], [[], "42"]);
}));

test("save-during-switch: the mood section left behind takes neither input nor save", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("条目");
  await page.evaluate(holdRead, "money");
  assert.deepEqual(await switchAndPress(page, "money", ".ll-mood-submit", ".ll-mood-note textarea"), [true, true]);
  await answer(page);
  await page.locator(".ll-money").waitFor();
  assert.equal(await record(page), null);
}));

test("enter-after-switch: after a touch Enter saves once, also from a note just typed; each submit leaves the other draft", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("条目");
  await toMoney(page);
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "dialog");
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await closed(page);
  assert.deepEqual(await booked(page), [-1200]);
  assert.deepEqual((await readDraft(page, "capture")).values, { note: "条目" });
  await openMoney(page);
  await page.keyboard.type("7");
  await toMood(page);
  await submit(page).click();
  await closed(page);
  assert.equal((await record(page)).note, "条目");
  assert.equal((await readDraft(page)).values.expression, "7");
  assert.deepEqual(await booked(page), [-1200]);
}));

test("R11: after a failed write the retry writes the record once, and it is there after a reload", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("条目");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(() => { window.__fail = 1; });
  await submit(page).click();
  await page.locator(".ll-mood-error").waitFor();
  await countWrites(page);
  await submit(page).click();
  await closed(page);
  assert.equal(await writes(page), 1);
  await reload(page);
  assert.deepEqual(await record(page), day({ note: "条目" }));
}));

test("the question writes nothing on cancel or system Back", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("我的");
  await write(page, { [TODAY]: day({ note: "别处" }) });
  await countWrites(page);
  for (const leave of [() => dialog(page).locator("[data-kit=cancel]").click(), () => page.evaluate(() => window.pressBack())]) {
    await submit(page).click();
    assert.match(await dialog(page).textContent(), /^这一天已有内容这一天现在的随记是：“别处”。要用你写的内容覆盖吗？/);
    await settle(page);
    await leave();
    await dialog(page).waitFor({ state: "detached" });
  }
  assert.equal(await writes(page), 0);
}));

test("late-money-paste: a clipboard answer after the form was left changes nothing", { skip }, mood(async page => {
  await openMoney(page);
  await page.keyboard.type("5");
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (command, args) => (command === "android_clipboard_text"
      ? new Promise(resolve => { window.__paste = () => resolve({ text: "99" }); }) : invoke(command, args));
  });
  const box = await page.locator(".ll-money-amount-button").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.locator(".ll-money-paste").click();
  await page.waitForFunction(() => window.__paste);
  await toMood(page);
  await page.evaluate(() => window.__paste());
  await toMoney(page);
  assert.deepEqual([await amount(page), (await readDraft(page)).values.expression], ["5", "5"]);
}));

test("segment-open-error: a section that does not open says so, the one on screen stays, and the tab works again", { skip }, mood(async page => {
  await plusMood(page);
  await page.evaluate(() => {
    const real = window.LifeLedgerLedger.createId;
    window.LifeLedgerLedger.createId = () => { window.LifeLedgerLedger.createId = real; throw new Error("placeholder failure"); };
  });
  await tab(page, "money").click();
  await toast(page, "没能打开");
  assert.deepEqual([await page.locator(".ll-mood").count(), await tab(page, "mood").getAttribute("aria-selected")], [1, "true"]);
  await toMoney(page);
  await closePanel(page);
  assert.equal(await sheet(page).count(), 0);
}));

// The Today page's own controls: setMood and its reason dialog, toggleHabit and the day note.
const START = day({ completed: ["h1", "gone"], mood: "低落", moodReason: "旧", note: "旧" });

test("mood, reason, habits and note are written as the Today page's own controls write them", { skip }, mood(async page => {
  await page.locator('#todayView [data-mood="平静"]').click();
  await page.locator("#moodReasonText").fill(" 原因 ");
  await page.locator("#saveMoodReason").click();
  await page.evaluate(date => { for (const id of ["h1", "h2"]) window.LifeLedgerFoundation.toggle(date, id); }, TODAY);
  // A tick on a card of Today is written after its pop.
  await page.waitForFunction(date => window.LifeLedgerData.read().logs[date].completed.includes("h2"), TODAY);
  await page.locator("#homeDayNote").fill("条目");
  const old = await record(page);
  assert.deepEqual(old, day({ completed: ["gone", "h2"], mood: "平静", moodReason: "原因", note: "条目" }));
  await write(page, { [TODAY]: START });
  await plusMood(page);
  await card(page, "calm").click();
  await reason(page, " 原因 ");
  await habitButton(page, "Habit 1").click();
  await habitButton(page, "Habit 2").click();
  await note(page).fill("条目");
  await submit(page).click();
  await closed(page);
  assert.deepEqual(await record(page), old);
}, { logs: { [TODAY]: START } }));
