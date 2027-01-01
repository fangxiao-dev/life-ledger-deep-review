// The photo in the mood and habits section (TKT-31), on the Android product with a real picture file and the real photo
// library: adding, framing, submit, the locked date and removal. Limits and what is given up:
// android-capture-photo-limits.browser.test.mjs; the branches case by case: android-capture-photo.test.mjs.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { readDraft } from "./helpers/android-drafts.mjs";
import { skip, sheet, closed, back, closePanel, settle } from "./helpers/capture-app.mjs";
import { TODAY, BEFORE, record, mood, plusMood, restart, note, submit, dialog, pickDate } from "./helpers/capture-mood.mjs";
import { attached, addButton, dateButton, locked, photoSheet, photoError, attach, library, failRecord, failRemoval, remove } from "./helpers/capture-photo.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

test("a picture is attached, framed, kept over closing the panel, and saved on the day with its framing", { skip }, mood(async page => {
  await plusMood(page);
  assert.equal(await submit(page).isDisabled(), true);
  await attach(page);
  assert.equal(await submit(page).isDisabled(), false, "a photo alone may be submitted");
  await attached(page).click();
  await settle(page);
  const frame = photoSheet(page).locator(".ll-photo-frame");
  await frame.focus();
  await page.keyboard.press("ArrowLeft");
  await photoSheet(page).locator("[data-action=fit]").click();
  assert.equal(await frame.getAttribute("data-x"), "45");
  // Back takes one layer at a time: the confirm, which cancels, the photo's sheet, the panel.
  await photoSheet(page).locator("[data-action=remove]").click();
  await dialog(page).waitFor();
  await settle(page);
  await back(page);
  await dialog(page).waitFor({ state: "detached" });
  await settle(page);
  await back(page);
  await photoSheet(page).waitFor({ state: "detached" });
  assert.equal(await sheet(page).count(), 1);
  await closePanel(page);
  await plusMood(page);
  await attached(page).click();
  await settle(page);
  assert.equal(await frame.getAttribute("data-x"), "45");
  await photoSheet(page).locator(".ll-mood-primary").click();
  await photoSheet(page).waitFor({ state: "detached" });
  const { photo } = (await readDraft(page, "capture")).values;
  assert.deepEqual([photo.savedOn, await library(page)], ["", []]);
  await submit(page).click();
  await closed(page);
  assert.equal(await record(page), null, "only a photo: the record is left alone");
  assert.equal(await readDraft(page, "capture"), null);
  await restart(page);
  assert.deepEqual(await library(page), [[TODAY, photo.backupId]]);
  const frames = await page.evaluate(() => JSON.parse(localStorage.getItem("life-ledger-photo-frames")));
  assert.deepEqual(frames[photo.backupId], { x: 45, y: 50, fit: "contain" });
  assert.equal(await attached(page).count(), 0);
  assert.match(await page.locator(".ll-photos").textContent(), /这一天已有 1 张/);
}));

test("R11: the photo stored and the record not: the date is locked, also after a kill, and again adds one photo", { skip }, mood(async page => {
  await plusMood(page);
  await pickDate(page, BEFORE);
  await note(page).fill("条目");
  await attach(page);
  await failRecord(page);
  await submit(page).click();
  await page.locator(".ll-mood-error").waitFor();
  assert.deepEqual([(await library(page)).map(row => row[0]), await record(page, BEFORE)], [[BEFORE], null]);
  assert.equal(await locked(page).textContent(), "照片已存在 11月24日。先点“完成记录”，或移除照片，再改日期。");
  assert.equal(await dateButton(page).isDisabled(), true);
  assert.equal((await readDraft(page, "capture")).values.photo.savedOn, BEFORE);
  await closePanel(page);
  await restart(page);
  await attached(page).waitFor();
  assert.deepEqual([await dateButton(page).isDisabled(), await page.getByRole("button", { name: "改为今天" }).isDisabled()], [true, true]);
  await submit(page).click();
  await closed(page);
  assert.equal((await library(page)).length, 1);
  assert.equal((await record(page, BEFORE)).note, "条目");
  assert.equal(await readDraft(page, "capture"), null);
}));

test("a removal that fails stays locked and Back still works; one that works unlocks", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("条目");
  await attach(page);
  await failRecord(page);
  await submit(page).click();
  await locked(page).waitFor();
  await failRemoval(page);
  await remove(page);
  await photoError(page).waitFor();
  assert.match(await photoError(page).textContent(), /照片没能移除/);
  assert.deepEqual([await dateButton(page).isDisabled(), (await library(page)).length], [true, 1]);
  await closePanel(page);
  await plusMood(page);
  await locked(page).waitFor();
  assert.equal(await photoError(page).count(), 0);
  await page.evaluate(() => window.__allowRemoval());
  await remove(page);
  await attached(page).waitFor({ state: "detached" });
  await locked(page).waitFor({ state: "detached" });
  assert.deepEqual([await dateButton(page).isDisabled(), await library(page), (await readDraft(page, "capture")).values],
    [false, [], { note: "条目" }]);
}));

const TEXTS = {
  en: { add: "Add photo", locked: "The photo is already saved on Nov 25. Save the entry or remove the photo before changing the date.", kept: /The photo was not removed/ },
  de: { add: "Foto hinzufügen", locked: "Das Foto ist schon am 25. Nov. gespeichert. Speichere den Eintrag oder entferne das Foto, bevor du das Datum änderst.", kept: /Das Foto wurde nicht entfernt/ },
};
for (const [lang, says] of Object.entries(TEXTS)) {
  test(`the photo reads in ${lang}`, { skip }, mood(async page => {
    await plusMood(page);
    assert.equal(await addButton(page).textContent(), says.add);
    await note(page).fill("x");
    await attach(page);
    await failRecord(page);
    await submit(page).click();
    assert.equal(await locked(page).textContent(), says.locked);
    await failRemoval(page);
    await remove(page);
    await photoError(page).waitFor();
    assert.match(await photoError(page).textContent(), says.kept);
  }, { lang }));
}
