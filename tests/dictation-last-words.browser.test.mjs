// The browser finishes a dictation a moment after it was stopped. The last words belong to the day or week in which it
// began, whatever the page shows by then. And a button that the app has ended does not show "listening" meanwhile.
import assert from "node:assert/strict";
import { DAY, PLACES, WEEK, both, closeDialog, ended, listening, openSettings, press, written } from "./helpers/dictation-page.mjs";

async function speak(page, place) {
  await place.open(page);
  await page.evaluate(() => { window.late = true; });
  await press(page, place);
  await page.evaluate(() => window.speech.say("First words"));
}

for (const [name, key, move] of [
  ["the day note", DAY, page => page.evaluate(() => LifeLedgerPage.shiftPlanningDay(-1))],
  ["its larger window", DAY, async page => {
    await page.locator("#journalPopoutDone").click();
    await page.evaluate(() => LifeLedgerPage.shiftPlanningDay(-1));
    await page.locator("#journalPopoutButton").click(); // the same field, now for the day before
  }],
  ["the weekly reflection", WEEK, page => page.locator("#previousWorkspaceWeek").click()],
]) both(`${name}: the last words stay where the dictation began`, async page => {
  const place = PLACES[name];
  await speak(page, place);
  await press(page, place);
  assert.deepEqual(await ended(page), ["stop"]);
  await move(page);
  await page.evaluate(() => window.speech.last("last words"));
  assert.deepEqual(await written(page), { [key]: "First words\nlast words" });
  assert.equal(await listening(page, place), 0);
});

for (const [name, place] of Object.entries(PLACES)) both(`${name}: ended by the app it no longer shows listening, and a press before the browser is done loses nothing`, async page => {
  await speak(page, place);
  await openSettings(page);
  assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0]);
  await closeDialog(page);
  await page.evaluate(() => { window.first = window.speech; });
  await press(page, place);
  assert.equal(await page.evaluate(() => window.speech === window.first), true, "no second dictation");
  await page.evaluate(() => window.first.last("last words"));
  assert.deepEqual(Object.values(await written(page)), ["First words\nlast words"]);
  await press(page, place);
  assert.equal(await page.evaluate(() => window.speech !== window.first), true);
  assert.equal(await listening(page, place), 1, "the next press starts");
});
