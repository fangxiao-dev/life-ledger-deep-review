// Browser dictation ends when its user has gone: another window, a hidden tab, a field that takes no text any more.
import assert from "node:assert/strict";
import { PLACES, both, comeBack, ended, leaveWindow, listening, press, setHidden } from "./helpers/dictation-page.mjs";

for (const [name, place] of Object.entries(PLACES)) {
  both(`${name}: it ends when another window gets the focus, although the page stays visible`, async page => {
    await place.open(page);
    await press(page, place);
    await page.clock.fastForward(3000);
    assert.equal(await listening(page, place), 1, "goes on while the user is here");
    await leaveWindow(page);
    assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0]);
    // Nothing of it is left: the next blur and hidden tab find no dictation to end.
    await comeBack(page);
    await leaveWindow(page);
    await setHidden(page, true);
    await page.clock.fastForward(3000);
    assert.deepEqual(await ended(page), []);
  });

  both(`${name}: the browser's question for the microphone does not end it, leaving afterwards does`, async page => {
    await place.open(page);
    await page.evaluate(() => { window.asking = true; });
    await press(page, place);
    await leaveWindow(page); // the question has the focus
    await page.clock.fastForward(20000);
    assert.deepEqual([await ended(page), await listening(page, place)], [[], 1], "while the question is open");
    await page.evaluate(() => window.speech.answer());
    await page.clock.fastForward(500); // the focus comes back a moment after the answer
    await comeBack(page);
    await page.clock.fastForward(3000);
    assert.deepEqual([await ended(page), await listening(page, place)], [[], 1], "after the answer");
    await leaveWindow(page);
    assert.deepEqual(await ended(page), ["stop"]);
  });

  both(`${name}: it ends in a hidden tab, also while the question is open`, async page => {
    await place.open(page);
    await press(page, place);
    await setHidden(page, true);
    assert.deepEqual(await ended(page), ["stop"]);
    await setHidden(page, false);
    await page.evaluate(() => { window.asking = true; });
    await press(page, place);
    await setHidden(page, true);
    assert.deepEqual([await ended(page), await listening(page, place)], [["abort"], 0]);
  });
}

both("it ends when the microphone was allowed but the user stays in another window", async page => {
  const place = PLACES["the day note"];
  await page.evaluate(() => { window.asking = true; });
  await press(page, place);
  await leaveWindow(page);
  await page.evaluate(() => window.speech.answer());
  await page.clock.fastForward(500);
  await page.clock.fastForward(500);
  await page.clock.fastForward(500);
  assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0]);
});

both("going to a future day ends it, and Stop works there at once", async page => {
  const place = PLACES["the day note"];
  await press(page, place);
  await page.evaluate(() => { window.speech.say("Example words"); LifeLedgerPage.shiftPlanningDay(1); });
  assert.equal(await page.locator("#homeDayNote").isDisabled(), true);
  await press(page, place);
  assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0], "Stop");
  await page.evaluate(() => LifeLedgerPage.shiftPlanningDay(-1));
  await press(page, place);
  await page.evaluate(() => LifeLedgerPage.shiftPlanningDay(1));
  await page.clock.fastForward(1000);
  assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0], "by itself");
  assert.deepEqual(await page.evaluate(() => Object.fromEntries(Object.entries(LifeLedgerData.read().logs).map(([day, log]) => [day, log.note]))), { "2026-12-27": "Example words" });
});

for (const name of ["the day note", "the weekly reflection"]) both(`${name}: a start that fails leaves nothing behind`, async page => {
  const place = PLACES[name];
  await place.open(page);
  await page.evaluate(() => { window.refuse = true; });
  await press(page, place);
  assert.equal(await listening(page, place), 0);
  await setHidden(page, true);
  await page.clock.fastForward(3000);
  assert.deepEqual(await ended(page), [], "no listener and no timer");
  await setHidden(page, false);
  await page.evaluate(() => { window.refuse = false; });
  await press(page, place);
  assert.deepEqual([await ended(page), await listening(page, place)], [[], 1], "the next press starts");
  await press(page, place);
  assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0]);
});
