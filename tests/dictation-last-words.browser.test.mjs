// The browser delivers the last words a moment after dictation was stopped. They belong to the day or week in which the
// dictation began, whatever the page shows by then. And the weekly reflection follows the same rules for its button.
import assert from "node:assert/strict";
import { PLACES, both, comeBack, ended, leaveWindow, listening, openView, press, setHidden } from "./helpers/dictation-page.mjs";

const written = page => page.evaluate(() => ({ ...Object.fromEntries(Object.entries(LifeLedgerData.read().logs).filter(([, log]) => log.note).map(([day, log]) => [day, log.note])), ...LifeLedgerData.read().weeklyOutputs }));
const DAY = "2026-12-27", WEEK = "2026-W52"; // a Sunday
async function speakAndLeave(page, place) {
  await place.open(page);
  await page.evaluate(() => { window.late = true; });
  await press(page, place);
  await page.evaluate(() => window.speech.say("First words"));
  await leaveWindow(page);
  assert.deepEqual(await ended(page), ["stop"]);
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
  await speakAndLeave(page, place);
  await comeBack(page);
  await move(page);
  await page.evaluate(() => window.speech.last("last words"));
  assert.deepEqual(await written(page), { [key]: "First words\nlast words" });
  assert.equal(await listening(page, place), 0);
});

both("the weekly reflection: scrolled away it goes on, behind Settings it ends", async page => {
  const place = PLACES["the weekly reflection"];
  await place.open(page);
  await press(page, place);
  await page.setViewportSize({ width: 1440, height: 420 });
  await page.evaluate(() => { document.body.style.paddingBottom = "1500px"; scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }); });
  const box = await page.locator(place.button).boundingBox();
  assert.ok(box.y + box.height < 0, "the button is above the window");
  await page.clock.fastForward(3000);
  assert.deepEqual([await ended(page), await listening(page, place)], [[], 1]);
  await page.evaluate(() => document.querySelector("#settingsButton").click());
  await page.clock.fastForward(1000);
  assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0]);
  await page.evaluate(() => document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close()));
  await openView(page, "today");
});

for (const [how, close] of [
  ["Done", page => page.locator("#journalPopoutDone").click()],
  ["a close from outside, as by the Mac menu", page => page.evaluate(() => document.querySelector("#journalPopout").close())],
]) both(`closing the larger window with ${how} ends its dictation`, async page => {
  const place = PLACES["its larger window"];
  await place.open(page);
  await press(page, place);
  await page.evaluate(() => window.speech.say("Example words"));
  await close(page);
  await page.clock.fastForward(1000);
  assert.equal(await page.locator("#journalPopout[open]").count(), 0);
  assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0]);
  await leaveWindow(page);
  await setHidden(page, true);
  await page.clock.fastForward(3000);
  assert.deepEqual(await ended(page), [], "no listener and no timer");
  assert.deepEqual(await page.evaluate(() => Object.fromEntries(Object.entries(LifeLedgerData.read().logs).map(([day, log]) => [day, log.note]))), { "2026-12-27": "Example words" });
});
