// Browser dictation ends in a hidden tab.
import assert from "node:assert/strict";
import { PLACES, both, ended, listening, press, setHidden } from "./helpers/dictation-page.mjs";

for (const [name, place] of Object.entries(PLACES)) {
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
