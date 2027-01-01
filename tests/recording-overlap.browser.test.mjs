// A save that is still on its way when the dialog is closed touches no later recording, and comes back if it failed.
import assert from "node:assert/strict";
import { close, dialog, draft, failsFor, finish, hosted, notes, noteList, notice, open, record, save, saved, start, today } from "./helpers/voice-page.mjs";
import { openEditor, openView, outputs } from "./helpers/midnight-page.mjs";

const WEEK = ".week-review-content .field-voice-button";
async function weekPage(page) {
  await openView(page, "week");
  await openEditor(page);
}
// A first recording stays on its way while the dialog is closed and a second one is made.
async function overlap(page, cloud, words) {
  words.splice(0, 1, "First words", "Second words");
  await record(page);
  const release = cloud.hold();
  await save(page);
  await close(page);
  await open(page);
  await start(page);
  return release;
}
async function finishSecond(page) {
  await finish(page);
  assert.equal(await draft(page).inputValue(), "Second words");
  assert.equal(await page.locator("#voiceSave").isEnabled(), true);
}

hosted("the first one arriving does not disturb the second", async (page, cloud, words) => {
  const release = await overlap(page, cloud, words);
  release();
  await failsFor(page, /Your previous recording was added/);
  assert.equal(await page.locator("#voicePause").isVisible(), true, "still recording");
  await finishSecond(page);
  await save(page);
  await saved(page);
  assert.deepEqual(await noteList(page), ["First words\n\nSecond words"]);
});

hosted("the first one failing is offered again, from any entry, for its own day", async (page, cloud, words) => {
  const day = await today(page);
  const release = await overlap(page, cloud, words);
  cloud.down = true;
  release();
  await failsFor(page, /previous recording \(\d{4}-\d\d-\d\d\) has not been added/);
  assert.equal(await page.locator("#voicePause").isVisible(), true, "still recording");
  await finishSecond(page);
  cloud.down = false;
  await save(page);
  await saved(page);
  assert.deepEqual(await noteList(page), ["Second words"]);
  await page.evaluate(() => LifeLedgerPage.selectPlanningDate("2026-01-05"));
  await weekPage(page);
  await open(page, WEEK);
  assert.equal(await draft(page).inputValue(), "First words");
  assert.match(await notice(page), new RegExp(day));
  await close(page);
  await open(page, WEEK);
  assert.equal(await draft(page).inputValue(), "First words", "looking at it keeps it");
  await save(page);
  await saved(page);
  assert.deepEqual(await notes(page), { [day]: "Second words\n\nFirst words" });
  assert.deepEqual(await outputs(page), {});
  await open(page, WEEK);
  assert.equal(await dialog(page).getAttribute("data-voice-phase"), "ready");
});

hosted("recording again drops the failed one and records for this entry", async (page, cloud, words) => {
  words.splice(0, 1, "First words", "Second words");
  await record(page);
  cloud.down = true;
  await save(page);
  await failsFor(page, /This has not been added to your journal yet/);
  await close(page);
  cloud.down = false;
  await weekPage(page);
  await open(page, WEEK);
  assert.equal(await draft(page).inputValue(), "First words");
  await page.locator("#voiceAgain").click();
  assert.equal(await notice(page), "");
  await start(page);
  await finish(page);
  await save(page);
  await saved(page);
  assert.deepEqual(Object.values(await outputs(page)), ["Second words"]);
  assert.deepEqual(await noteList(page), []);
  await open(page, WEEK);
  assert.equal(await dialog(page).getAttribute("data-voice-phase"), "ready");
});

