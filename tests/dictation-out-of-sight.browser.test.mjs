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
const BARS = { "a message": "#toast", "the tab bar": ".sidebar", "the top bar": ".topbar", "the edit button": ".tc-edit-toggle", "the edit bar": ".tc-bar" };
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

both("on a phone the first-run hint does not end it, at the middle of the screen or over the button", async page => {
  await page.addInitScript(() => localStorage.removeItem("life-ledger-today-cards-onboarding-dismissed"));
  await page.setViewportSize({ width: 390, height: 700 });
  await page.reload();
  await page.locator("#tcOnboardHint").waitFor();
  const place = PLACES["the day note"];
  await press(page, place);
  const hintAt = (x, y) => page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".tc-onboard-hint")), [x, y]);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  assert.ok((await page.locator(place.button).boundingBox()).y > 700, "the button is out of the window");
  assert.equal(await hintAt(195, 350), true, "the hint is at the middle of the screen");
  await page.clock.fastForward(1000);
  assert.deepEqual([await ended(page), await listening(page, place)], [[], 1], "scrolled away");
  const hint = await page.locator("#tcOnboardHint").boundingBox(), button = await page.locator(place.button).boundingBox();
  await page.evaluate(top => scrollBy({ top, behavior: "instant" }), button.y + button.height / 2 - hint.y - hint.height / 2);
  const over = await page.locator(place.button).boundingBox();
  assert.equal(await hintAt(over.x + over.width / 2, over.y + over.height / 2), true, "the hint is over the button");
  await page.clock.fastForward(1000);
  assert.deepEqual([await ended(page), await listening(page, place)], [[], 1], "behind the hint");
});
