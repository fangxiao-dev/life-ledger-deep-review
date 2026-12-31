// Browser dictation goes on while its stop button is only out of sight, and in the week it ends like the day note.
import assert from "node:assert/strict";
import { PLACES, both, ended, openView, press } from "./helpers/dictation-page.mjs";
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

both("the weekly dictation ends with its page and with its collapsed card", async page => {
  const place = PLACES["the weekly reflection"];
  await place.open(page);
  await press(page, place);
  await openView(page, "today");
  await page.clock.fastForward(1000);
  assert.deepEqual(await ended(page), ["stop"], "another page");
  await place.open(page);
  await press(page, place);
  await page.locator('[data-module="review"] .module-collapse-toggle').click();
  await page.clock.fastForward(1000);
  assert.deepEqual(await ended(page), ["stop"], "collapsed");
});
