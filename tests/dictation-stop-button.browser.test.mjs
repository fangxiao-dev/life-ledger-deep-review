// Browser dictation goes on only while its stop button can be pressed.
import assert from "node:assert/strict";
import { PLACES, both, ended, openView, press } from "./helpers/dictation-page.mjs";

const scrollAway = async page => {
  await page.setViewportSize({ ...page.viewportSize(), height: 420 });
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  const box = await page.locator("#journalDictate").boundingBox();
  assert.ok(box.y > 420, "the button is out of the window");
};

// Situations in which it goes on, and in which it ends.
const goesOn = {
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
// Puts an element of the page over the button and makes sure that a press there would hit it.
const cover = selector => page => page.evaluate(selector => {
  const element = document.querySelector(selector), button = document.querySelector("#journalDictate"), box = button.getBoundingClientRect();
  element.style.cssText = "display:block;position:fixed;z-index:99999;left:0;top:0;right:auto;bottom:auto;margin:0;transform:none;width:200px;height:100px;opacity:1;visibility:visible;pointer-events:auto";
  const at = element.getBoundingClientRect(); // a parent with a filter moves the origin of position: fixed
  element.style.left = `${box.x - 20 - at.x}px`;
  element.style.top = `${box.y - 20 - at.y}px`;
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  if (!hit?.closest(selector) || button.contains(hit)) throw new Error(`${selector} is not over the button: ${hit?.outerHTML.slice(0, 80)}`);
}, selector);
const BARS = { "a message": "#toast", "the tab bar": ".sidebar", "the top bar": ".topbar", "the edit button": ".tc-edit-toggle" };
for (const [name, selector] of Object.entries(BARS)) goesOn[`${name} over it`] = cover(selector);
const ends = {
  "the focus tab": page => page.evaluate(() => LifeLedgerPage.setDailyToolPage("focus")),
  "the larger window": page => page.locator("#journalPopoutButton").click(),
  "Settings": page => page.locator("#settingsButton").click(),
  "Settings after scrolling away": async page => {
    await scrollAway(page);
    await page.evaluate(() => document.querySelector("#settingsButton").click());
  },
  "another page": page => openView(page, "week"),
  "the day drawer": async page => {
    await page.evaluate(() => LifeLedgerPage.openDrawer("2026-12-27"));
    await page.locator("#dayDrawer.open").waitFor();
  },
  "the quick ledger sheet": async page => {
    await page.evaluate(() => LifeLedgerTodayCards.show("spending"));
    await page.locator(".tw-card.tw-spending .tc-card-hit").click();
    await page.locator("#todayLedgerSheet.is-open").waitFor();
  },
  "the phone's More menu": async page => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#journalDictate").evaluate(button => button.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.evaluate(() => document.querySelector(".nav-more").click());
    await page.locator(".nav-more-sheet button").first().waitFor({ state: "attached" });
    await cover(".nav-more-sheet")(page);
  },
  "the card taken off Today": async page => {
    await page.locator("#tcEditToggle").click();
    await page.locator('#todayView > [data-card="tools"] [data-tc="hide"]').click();
  },
};

const check = (situations, listeningAfter) => async page => {
  const listening = page.locator("#journalDictate.is-listening"), size = page.viewportSize();
  for (const [name, enter] of Object.entries(situations)) {
    await page.locator("#journalDictate").click();
    await listening.waitFor();
    await enter?.(page);
    await page.clock.fastForward(1000);
    assert.equal(await listening.count(), listeningAfter, name);
    await page.evaluate(() => {
      document.body.style.paddingBottom = "";
      for (const covering of ["#toast", ".sidebar", ".topbar", ".tc-edit-toggle", ".nav-more-sheet"]) document.querySelector(covering).removeAttribute("style");
      if (document.querySelector(".nav-more-sheet button")) document.querySelector(".nav-more").click();
      document.querySelector("#toast").classList.remove("show");
      document.querySelector("#journalDictate.is-listening")?.click();
      document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
      document.querySelector("#dayDrawer.open #closeDrawer")?.click();
      document.querySelector("#todayLedgerSheet.is-open [data-tls-close]")?.click();
      LifeLedgerPage.setDailyToolPage("journal", { smooth: false });
    });
    await openView(page, "today");
    await page.setViewportSize(size);
  }
};
both("the dictation into the day note ends as soon as its stop button cannot be pressed", check(ends, 0));
both("the dictation goes on while its stop button is only scrolled away or behind a small bar", check(goesOn, 1));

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
