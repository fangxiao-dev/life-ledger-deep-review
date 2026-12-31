// Browser dictation ends when its user has gone: another window (a hidden tab has a file of its own).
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
}
