// The photo in the mood and habits section (TKT-31): a photo that is gone, the limit of a day, and what is given up
// because the panel was left or gave up waiting. Adding and submitting: android-capture-photo.browser.test.mjs.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { toMoney } from "./helpers/android-page.mjs";
import { readDraft } from "./helpers/android-drafts.mjs";
import { skip, closed, closePanel } from "./helpers/capture-app.mjs";
import { TODAY, BEFORE, record, mood, plusMood, restart, note, submit, pickDate, card } from "./helpers/capture-mood.mjs";
import { attached, addButton, dateButton, locked, photoError, pick, attach, library, put, failRecord, holdPictures } from "./helpers/capture-photo.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

test("a stored photo removed elsewhere is gone without a word; one never stored is asked for again after a kill", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("条目");
  await attach(page);
  await failRecord(page);
  await submit(page).click();
  await locked(page).waitFor();
  await closePanel(page);
  await page.evaluate(() => new Promise(resolve => {
    const open = indexedDB.open("life-ledger-photos", 1);
    open.onsuccess = () => {
      const transaction = open.result.transaction("photos", "readwrite");
      transaction.objectStore("photos").clear();
      transaction.oncomplete = () => { open.result.close(); resolve(); };
    };
  }));
  await plusMood(page);
  assert.deepEqual([await attached(page).count(), await locked(page).count(), await dateButton(page).isDisabled()], [0, 0, false]);
  assert.doesNotMatch(await page.locator(".ll-mood").textContent(), /照片需要重新选择/);
  await attach(page);
  await closePanel(page);
  await restart(page);
  assert.match(await page.locator(".ll-mood-draft").textContent(), /照片需要重新选择/);
  assert.deepEqual([await attached(page).count(), await note(page).inputValue()], [0, "条目"]);
}));

test("three photos on the day: none can be added; a third that arrives meanwhile is refused at submit", { skip }, mood(async page => {
  await put(page, TODAY, ["a", "b", "c"]);
  await put(page, BEFORE, ["d", "e"]);
  await plusMood(page);
  await page.getByText("这一天已经保存了三张照片。").waitFor();
  assert.equal(await addButton(page).isDisabled(), true);
  await pickDate(page, BEFORE);
  await page.getByText("这一天已有 2 张").waitFor();
  await note(page).fill("条目");
  await attach(page);
  await put(page, BEFORE, ["f"]);
  await submit(page).click();
  await photoError(page).waitFor();
  assert.match(await photoError(page).textContent(), /这一天已经保存了三张照片/);
  assert.deepEqual([await record(page, BEFORE), (await library(page)).length, await dateButton(page).isDisabled()], [null, 6, false]);
  // Another day takes it.
  await pickDate(page, "2026-11-23");
  await photoError(page).waitFor({ state: "detached" });
  await submit(page).click();
  await closed(page);
  assert.equal((await library(page)).filter(row => row[0] === "2026-11-23").length, 1);
}));

test("a picture still being prepared: nothing to press; leaving the panel or the section gives it up", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("条目");
  for (const leave of [async () => { await closePanel(page); await plusMood(page); },
    async () => { await toMoney(page); await page.locator('.ll-money-sheet [role=tab][data-key="mood"]').click(); await page.locator(".ll-mood").waitFor(); }]) {
    await holdPictures(page);
    await pick(page);
    await page.getByText("正在处理照片").waitFor();
    assert.deepEqual([await submit(page).isDisabled(), await addButton(page).isDisabled()], [true, true]);
    await leave();
    assert.deepEqual([await page.getByText("正在处理照片").isVisible(), await submit(page).isDisabled()], [false, false]);
    await page.evaluate(() => window.__release());
    await page.waitForTimeout(500);
    assert.equal(await attached(page).count(), 0);
  }
  assert.equal((await readDraft(page, "capture")).values.photo, undefined);
}));

test("a look-up that answers after the panel gave up does not cover the direct entry's photo", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("旧草稿");
  await attach(page);
  const old = (await readDraft(page, "capture")).values.photo.backupId;
  await closePanel(page);
  // The photo library does not open for the next opening until window.__release().
  await page.evaluate(() => {
    const open = IDBFactory.prototype.open;
    const gate = new Promise(resolve => { window.__release = resolve; });
    IDBFactory.prototype.open = function (name, ...rest) {
      const request = open.call(this, name, ...rest);
      if (name !== "life-ledger-photos") return request;
      IDBFactory.prototype.open = open;
      Object.defineProperty(request, "onsuccess", { set(handler) { request.addEventListener("success", () => gate.then(handler)); } });
      return request;
    };
  });
  await page.locator(".ll-android-nav .kit-add").click();
  await page.locator("[data-mood-direct]").click({ timeout: 15000 });
  await attach(page);
  const shown = await attached(page).locator("img").getAttribute("src");
  await page.evaluate(() => window.__release());
  await page.waitForTimeout(500);
  assert.equal(await attached(page).locator("img").getAttribute("src"), shown);
  await card(page, "good").click();
  await submit(page).click();
  await closed(page);
  const rows = await library(page);
  assert.deepEqual([rows.length, rows[0][1] === old], [1, false]);
  assert.equal((await readDraft(page, "capture")).values.photo.backupId, old, "the older draft stays");
}));
