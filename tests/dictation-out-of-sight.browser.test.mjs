// Browser dictation goes on while its stop button is only out of sight: scrolled away, or behind a small bar.
import assert from "node:assert/strict";
import { PLACES, both, ended, listening, press } from "./helpers/dictation-page.mjs";
import { check, cover, scrollAway } from "./helpers/dictation-button.mjs";

const scrolled = {
  "nothing": null,
  "scrolled away": scrollAway,
  "scrolled away upwards": async page => {
    await page.setViewportSize({ ...page.viewportSize(), height: 420 });
    await page.evaluate(() => {
      document.body.style.paddingBottom = "900px";
      scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    });
    const box = await page.locator("#journalDictate").boundingBox();
    assert.ok(box.y + box.height < 0, "the button is above the window");
  },
  "under the strip at the top": page => page.evaluate(() => {
    const y = document.querySelector("#journalDictate").getBoundingClientRect().y;
    document.body.style.paddingBottom = "900px";
    scrollBy({ top: y - 2, behavior: "instant" });
  }),
};
const BARS = { "a message": "#toast", "the tab bar": ".sidebar", "the top bar": ".topbar", "the edit button": ".tc-edit-toggle" };
const behindBars = Object.fromEntries(Object.entries(BARS).map(([name, selector]) => [`${name} over it`, cover(selector)]));
both("the dictation goes on while its stop button is only scrolled away", check(scrolled, 1));
both("the dictation goes on while its stop button is behind a small bar", check(behindBars, 1));

both("the weekly reflection goes on while its stop button is only scrolled away", async page => {
  const place = PLACES["the weekly reflection"];
  await place.open(page);
  await press(page, place);
  await page.setViewportSize({ width: 1440, height: 420 });
  await page.evaluate(() => { document.body.style.paddingBottom = "1500px"; scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }); });
  const box = await page.locator(place.button).boundingBox();
  assert.ok(box.y + box.height < 0, "the button is above the window");
  await page.clock.fastForward(3000);
  assert.deepEqual([await ended(page), await listening(page, place)], [[], 1]);
});
