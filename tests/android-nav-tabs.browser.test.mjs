// Android navigation (S-shell, R5): the fixed tabs and the "+" button.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { TABS, onAndroid, openTab, ready } from "./helpers/android-page.mjs";

before(assertAndroidDistFresh);
const skip = !hasPlaywright;
const LABELS = { zh: ["今日", "记账", "时间轴", "习惯"], en: ["Today", "Money", "History", "Habits"], de: ["Heute", "Geld", "Verlauf", "Routine"] };

for (const [lang, labels] of Object.entries(LABELS)) {
  test(`R5: ${lang} tab labels stay on one line at 360 wide with 130% text`, { skip }, () => onAndroid(async (page, { errors }) => {
    await page.addStyleTag({ content: ".kit-tab-label { font-size: 14.3px !important; }" });
    const measured = await page.locator(".ll-android-nav .kit-tab-label").evaluateAll(nodes => nodes.map(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return { text: node.textContent, lines: range.getClientRects().length,
        // The label box grows with its text, so it is also held against its tab.
        fits: node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().width <= node.closest(".kit-tab").getBoundingClientRect().width };
    }));
    assert.deepEqual(measured, labels.map(text => ({ text, lines: 1, fits: true })));
    assert.deepEqual(errors, []);
  }, { width: 360, height: 800, lang }));
}

test("R5: Android has its own fixed tabs; a saved page order and a core default play no part", { skip }, () => onAndroid(async (page, { errors }) => {
  await page.evaluate(() => localStorage.setItem("life-ledger-nav-order", JSON.stringify(["habits", "week", "review", "today"])));
  await page.reload();
  await ready(page);
  assert.deepEqual(await page.locator(".ll-android-nav .kit-tab-label").allTextContents(), LABELS.zh);
  assert.equal(await page.evaluate(() => "PHONE_DEFAULT_TABS" in LifeLedgerCore.navigation), false);
  assert.equal(await page.locator(".sidebar, .topbar, #weekView, #longrangeView, #insightsView, #reviewView").count(), 0);
  assert.deepEqual(errors, []);
}));

test("each tab has one screen-reader heading naming it, in the current language, outside the layout", { skip }, async () => {
  for (const [lang, labels] of Object.entries(LABELS)) {
    await onAndroid(async (page, { errors }) => {
      for (const [index, view] of TABS.entries()) {
        await openTab(page, view);
        await page.waitForFunction(() => !document.querySelector("#ledgerView.active") || document.querySelector(".money-title"));
        assert.deepEqual(await page.locator("h1").allTextContents(), [labels[index]], `${lang} ${view}`);
      }
      const size = await page.evaluate(() => [document.querySelector("h1").offsetWidth, document.querySelector(".ll-android-bar").offsetHeight]);
      assert.deepEqual(size, [1, 48]);
      assert.deepEqual(errors, []);
    }, { lang });
  }
});

test("“+” opens the capture panel over the current page", { skip }, () => onAndroid(async (page, { errors }) => {
  await page.locator(".ll-android-nav .kit-add").click();
  await page.locator(".ll-money-sheet").waitFor();
  assert.equal(await page.evaluate(() => document.body.dataset.activeView), "today");
  assert.deepEqual(errors, []);
}));
