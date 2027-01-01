// Browser dictation ends when its stop button cannot be pressed any more.
import { both, openView } from "./helpers/dictation-page.mjs";
import { check, cover, scrollAway } from "./helpers/dictation-button.mjs";

const pagesAndWindows = {
  "the focus tab": page => page.evaluate(() => LifeLedgerPage.setDailyToolPage("focus")),
  "the larger window": page => page.locator("#journalPopoutButton").click(),
  "Settings": page => page.locator("#settingsButton").click(),
  "Settings after scrolling away": async page => {
    await scrollAway(page);
    await page.evaluate(() => document.querySelector("#settingsButton").click());
  },
  "another page": page => openView(page, "week"),
};
const onTop = {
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
    await page.evaluate(() => document.querySelector(".nav-more").click());
    await page.locator(".nav-more-sheet button").first().waitFor({ state: "attached" });
    // The narrow layout still moves for a while after the resize: cover the button only once it stays where it is.
    for (let before, now; ; before = now) {
      now = await page.locator("#journalDictate").evaluate(button => {
        button.scrollIntoView({ block: "center", behavior: "instant" });
        return button.getBoundingClientRect().y + scrollY;
      });
      if (now === before) break;
      await page.waitForTimeout(500);
    }
    await cover(".nav-more-sheet")(page);
  },
  "the card taken off Today": async page => {
    await page.locator("#tcEditToggle").click();
    await page.locator('#todayView > [data-card="tools"] [data-tc="hide"]').click();
  },
};
both("the dictation into the day note ends with another page, tab or window over it", check(pagesAndWindows, 0));
both("the dictation into the day note ends under a drawer, a sheet or a menu, and without its card", check(onTop, 0));
