// Browser dictation in the weekly reflection and the larger window ends when its stop button goes.
import assert from "node:assert/strict";
import { DAY, PLACES, both, ended, listening, openView, press, written } from "./helpers/dictation-page.mjs";

both("the weekly dictation ends with another page, with its collapsed card and behind Settings", async page => {
  const place = PLACES["the weekly reflection"];
  for (const [name, leave] of [
    ["another page", () => openView(page, "today")],
    ["collapsed", () => page.locator('[data-module="review"] .module-collapse-toggle').click()],
    ["Settings", () => page.evaluate(() => document.querySelector("#settingsButton").click())],
  ]) {
    await place.open(page);
    await press(page, place);
    await leave();
    await page.clock.fastForward(1000);
    assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0], name);
    if (name === "collapsed") await page.locator('[data-module="review"] .module-collapse-toggle').click();
  }
});

for (const [how, close] of [
  ["Done", page => page.locator("#journalPopoutDone").click()],
  ["a close from outside, as by the Mac menu", page => page.evaluate(() => document.querySelector("#journalPopout").close())],
]) both(`closing the larger window with ${how} ends its dictation`, async page => {
  const place = PLACES["its larger window"];
  await place.open(page);
  await page.evaluate(() => { window.late = true; });
  await press(page, place);
  await page.evaluate(() => window.speech.say("Example words"));
  // Looked at in the close event itself, after the window's own handler: not after the next tick of the timer.
  await page.evaluate(() => document.querySelector("#journalPopout").addEventListener("close", () => { window.atClose = [[...window.ended], document.querySelector("#journalPopoutDictate").matches(".is-listening")]; }));
  await close(page);
  await page.waitForFunction(() => window.atClose);
  // Ended by stop, never abort. Twice when the half-second check falls between the closing of the window and its close
  // event; browsers ignore the second call.
  const byStop = /^stop(,stop)?$/;
  const [atClose, listening] = await page.evaluate(() => window.atClose);
  assert.match(atClose.join(), byStop, "at once, before the browser is done");
  assert.equal(listening, false, "no longer listening at once");
  assert.match((await ended(page)).join(), byStop);
  await page.clock.fastForward(3000);
  assert.deepEqual(await ended(page), [], "no timer");
  assert.deepEqual(await written(page), { [DAY]: "Example words" });
});
