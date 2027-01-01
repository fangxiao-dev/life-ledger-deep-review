// A dictation that never came to listen leaves nothing behind: the microphone refused (Safari sends an error and no end
// event), a start that fails, and one ended while the browser still asks for the microphone.
import assert from "node:assert/strict";
import { PLACES, both, closeDialog, ended, listening, openSettings, press } from "./helpers/dictation-page.mjs";

async function startsAgain(page, place) {
  assert.equal(await listening(page, place), 0);
  await openSettings(page);
  assert.deepEqual(await ended(page), [], "no timer is left");
  await closeDialog(page);
  await page.evaluate(() => { window.asking = window.refuse = false; });
  await press(page, place);
  assert.deepEqual([await ended(page), await listening(page, place)], [[], 1], "the next press starts");
  await press(page, place);
  assert.deepEqual([await ended(page), await listening(page, place)], [["stop"], 0]);
}

for (const [name, place] of Object.entries(PLACES)) {
  both(`${name}: after a refused microphone the button is back and the next press starts`, async page => {
    await place.open(page);
    await page.evaluate(() => { window.asking = true; });
    await press(page, place);
    const label = await page.locator(place.button).getAttribute("aria-label");
    await page.evaluate(() => window.speech.deny());
    if (name === "the weekly reflection") assert.deepEqual([label, await page.locator(place.button).innerText()], ["Listening… tap to stop", "Dictate"]);
    await startsAgain(page, place);
  });

  both(`${name}: while the question is open, Stop and something on top abort it`, async page => {
    await place.open(page);
    await page.evaluate(() => { window.asking = true; });
    await press(page, place);
    await press(page, place);
    assert.deepEqual([await ended(page), await listening(page, place)], [["abort"], 0], "Stop");
    await press(page, place);
    await openSettings(page);
    assert.deepEqual(await ended(page), ["abort"], "Settings on top");
    await closeDialog(page);
    await startsAgain(page, place);
  });

  both(`${name}: a start that fails leaves nothing behind`, async page => {
    await place.open(page);
    await page.evaluate(() => { window.refuse = true; });
    await press(page, place);
    await startsAgain(page, place);
  });
}
