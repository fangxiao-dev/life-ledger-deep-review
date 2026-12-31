// Situations around the stop button of the dictation into the day note, for the dictation-stop-button and dictation-goes-on tests.
import assert from "node:assert/strict";
import { openView } from "./dictation-page.mjs";

export const scrollAway = async page => {
  await page.setViewportSize({ ...page.viewportSize(), height: 420 });
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  const box = await page.locator("#journalDictate").boundingBox();
  assert.ok(box.y > 420, "the button is out of the window");
};

// Puts an element of the page over the button and makes sure that a press there would hit it.
export const cover = selector => page => page.evaluate(selector => {
  const element = document.querySelector(selector), button = document.querySelector("#journalDictate");
  element.style.cssText = "display:block;position:fixed;z-index:99999;left:0;top:0;right:auto;bottom:auto;margin:0;transform:none;width:200px;height:100px;opacity:1;visibility:visible;pointer-events:auto";
  button.scrollIntoView({ block: "center", behavior: "instant" }); // a bar taken out of the layout moves the page
  const box = button.getBoundingClientRect();
  const at = element.getBoundingClientRect(); // a parent with a filter moves the origin of position: fixed
  element.style.left = `${box.x - 20 - at.x}px`;
  element.style.top = `${box.y - 20 - at.y}px`;
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  if (!hit?.closest(selector) || button.contains(hit)) throw new Error(`${selector} is not over the button: ${hit?.outerHTML.slice(0, 80)}`);
}, selector);
// Enters each situation with a dictation running and looks whether it still runs a second later.
export const check = (situations, listeningAfter) => async page => {
  const listening = page.locator("#journalDictate.is-listening"), size = page.viewportSize();
  for (const [name, enter] of Object.entries(situations)) {
    await page.locator("#journalDictate").click();
    await listening.waitFor();
    await enter?.(page);
    await page.clock.fastForward(1000);
    assert.equal(await listening.count(), listeningAfter, name);
    await page.evaluate(() => {
      document.body.style.paddingBottom = "";
      for (const covering of ["#toast", ".sidebar", ".topbar", ".tc-edit-toggle", ".tc-bar", ".nav-more-sheet"]) document.querySelector(covering).removeAttribute("style");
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
