// Browser dictation goes on as long as the browser keeps it: with another window in front, on a future day, and in a
// hidden tab, which is the browser's business.
import assert from "node:assert/strict";
import { DAY, PLACES, WEEK, both, comeBack, ended, leaveWindow, listening, press, setHidden, written } from "./helpers/dictation-page.mjs";

const say = (page, text) => page.evaluate(text => window.speech.say(text), text);

for (const [name, place] of Object.entries(PLACES)) {
  const week = name === "the weekly reflection", key = week ? WEEK : DAY;

  both(`${name}: another window, a hidden tab and a future ${week ? "week" : "day"} do not end it, Stop does`, async page => {
    await place.open(page);
    await press(page, place);
    await say(page, "One");
    await leaveWindow(page);
    await setHidden(page, true);
    await page.clock.fastForward(3000);
    await say(page, "two");
    await setHidden(page, false);
    await comeBack(page);
    if (week) await page.locator("#nextWorkspaceWeek").click();
    else await page.evaluate(() => LifeLedgerPage.shiftPlanningDay(1));
    await page.clock.fastForward(3000);
    await say(page, "three");
    assert.deepEqual([await ended(page), await listening(page, place)], [[], 1]);
    await press(page, place);
    assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0]);
    assert.deepEqual(await written(page), { [key]: "One\ntwo\nthree" });
  });

  both(`${name}: allowed by someone still in another window it goes on, and the browser may end it`, async page => {
    await place.open(page);
    await page.evaluate(() => { window.asking = true; });
    await press(page, place);
    await leaveWindow(page);
    await page.clock.fastForward(20000);
    await page.evaluate(() => window.speech.answer());
    await page.clock.fastForward(5000);
    await comeBack(page);
    await say(page, "Words");
    assert.deepEqual([await ended(page), await listening(page, place)], [[], 1]);
    assert.deepEqual(await written(page), { [key]: "Words" });
    await page.evaluate(() => window.speech.onend()); // as some browsers do in a hidden tab
    assert.equal(await listening(page, place), 0);
    await press(page, place);
    assert.equal(await listening(page, place), 1, "the next press starts");
  });
}
