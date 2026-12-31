// Current behaviour shared by Web and the Mac app, pinned before the Android shell work (S-shared, R22).
// Each case runs on the Web build as is and again with the Mac shell injected. Later tickets only add cases.
// Saving behaviour is in shared-web-mac-saves.browser.test.mjs (file time limit).
import test from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { onPhone } from "./helpers/web-mac.mjs";

const visibleButtons = (page, selector) => page.locator(selector).evaluateAll(nodes => nodes
  .filter(node => node.getClientRects().length)
  .map(node => `${node.dataset.view || node.dataset.go || "more"}:${node.querySelector(".nav-label").innerText.trim()}`));

const STARTERS = [
  ["exercise", "运动"], ["reading", "阅读"], ["sleep2330", "23:30 前睡"], ["hydration", "饮水"],
  ["meditation", "冥想"], ["deepwork", "深度工作"], ["language", "语言学习"], ["strength", "力量训练"],
];

for (const mac of [false, true]) {
  const edition = mac ? "Mac shell" : "Web";

  test(`${edition}: phone width tab bar, item by item`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    assert.deepEqual(await visibleButtons(page, ".main-nav > .nav-item"), ["today:今日", "week:本周", "timeline:时间轴", "ledger:记账", "more:更多"]);
    await page.click(".main-nav > .nav-more");
    assert.deepEqual(await visibleButtons(page, ".nav-more-sheet [data-go]"), ["longrange:长期", "review:复盘", "habits:习惯设置"]);
    await page.click(".main-nav > .nav-more");
    for (const view of ["week", "timeline", "ledger", "today"]) {
      await page.click(`.main-nav > .nav-item[data-view="${view}"]`);
      await page.waitForFunction(v => document.body.dataset.activeView === v, view);
    }
    for (const view of ["longrange", "review", "habits"]) {
      await page.click(".main-nav > .nav-more");
      await page.click(`.nav-more-sheet [data-go="${view}"]`);
      await page.waitForFunction(v => document.body.dataset.activeView === v, view);
    }
  }));

  test(`${edition}: no stored records gives the 8 starter habits`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    assert.deepEqual(await page.evaluate(() => window.LifeLedgerData.read().habits.map(habit => habit.id)), STARTERS.map(([id]) => id));
    await page.click(".main-nav > .nav-more");
    await page.click('.nav-more-sheet [data-go="habits"]');
    const rows = page.locator("#habitsView .habit-settings-row");
    await rows.first().waitFor();
    assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => [node.dataset.id, node.querySelector(".habit-settings-main strong").innerText.trim()])), STARTERS);
  }));

  test(`${edition}: the monthly variable budget left leaves fixed costs out`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    await page.evaluate(() => {
      const L = window.LifeLedgerLedger;
      const ledger = L.normalize(undefined, { lang: "zh" });
      ledger.settings.monthlyBudgetMinor = 50000;
      const fixed = ledger.settings.fixedCategoryIds[0];
      const other = ledger.categories.find(c => c.kind === "expense" && !c.isGroup && c.id !== fixed && c.parentId !== fixed).id;
      const now = new Date();
      const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
      const entry = (id, categoryId, amountMinor) => ({ id, accountId: ledger.accounts[0].id, categoryId, amountMinor, currency: "EUR", date, note: "条目" });
      ledger.transactions = [entry("t-1", other, -12000), entry("t-2", fixed, -80000)];
      window.LifeLedgerData.update(data => { data.ledger = ledger; });
    });
    await page.click('.main-nav > .nav-item[data-view="ledger"]');
    const box = page.locator(".money-budget-meta > span").first();
    await box.waitFor();
    assert.equal((await box.innerText()).replace(/\s/g, ""), "可变支出预算€500，还剩€380");
  }));
}

// Added by TKT-30, run before its changes: a saved page order (Settings) still decides the phone tabs.
for (const mac of [false, true]) {
  test(`${mac ? "Mac shell" : "Web"}: a saved page order decides the phone tabs`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    assert.deepEqual(await visibleButtons(page, ".main-nav > .nav-item"), ["ledger:记账", "review:复盘", "timeline:时间轴", "today:今日", "more:更多"]);
  }, () => localStorage.setItem("life-ledger-nav-order", JSON.stringify(["ledger", "review", "timeline", "today", "week", "longrange"]))));
}

// Added by TKT-06, run on the base before its changes: here the spending card keeps its own quick sheet (Android opens
// the capture panel instead), and the entry goes on the day Today shows.
for (const mac of [false, true]) {
  test(`${mac ? "Mac shell" : "Web"}: the spending card opens its quick sheet and books on the day shown`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    const past = await page.evaluate(() => {
      const day = new Date();
      day.setDate(day.getDate() - 2);
      window.LifeLedgerTodayCards.show("rhythm");
      window.LifeLedgerTodayCards.show("spending");
      return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    });
    await page.locator(`[data-card="rhythm"] button[data-date="${past}"]`).click();
    await page.locator('[data-card="spending"] .tc-card-hit').click({ position: { x: 60, y: 16 } });
    await page.locator("#todayLedgerSheet.is-open input[name=quick]").fill("12 Rewe");
    await page.locator("#todayLedgerSheet [data-tls-save]").click();
    await page.waitForFunction(() => window.LifeLedgerData.read().ledger?.transactions.length === 1);
    assert.deepEqual(await page.evaluate(() => window.LifeLedgerData.read().ledger.transactions.map(entry => [entry.date, entry.amountMinor])), [[past, -1200]]);
  }, () => localStorage.setItem("life-ledger-today-cards-onboarding-dismissed", "1")));
}
