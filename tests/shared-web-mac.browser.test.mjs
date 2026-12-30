// Current behaviour shared by Web and the Mac app, pinned before the Android shell work (S-shared, R22).
// Each case runs on the Web build as is and again with the Mac shell injected. Later tickets only add cases.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";
import { serve } from "./helpers/static-server.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHELL = { js: readFileSync(join(repoRoot, "desktop/mac/shell.js"), "utf8"), css: readFileSync(join(repoRoot, "desktop/mac/shell.css"), "utf8") };

function macShell({ js, css }) {
  window.__TAURI__ = {
    core: { invoke: async () => null },
    event: { listen: async () => () => {} },
    window: { getCurrentWindow: () => ({ show: async () => {}, isFullscreen: async () => false }) },
    app: { getVersion: async () => "3.1.0" },
  };
  new Function(js)();
  document.addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
  });
}

async function onPhone(mac, run) {
  const server = await serve(join(repoRoot, "public"));
  const pw = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  // "chromium" channel: the full browser, so no separate headless shell is needed.
  const browser = await (mac ? pw.webkit.launch({ headless: true }) : pw.chromium.launch({ headless: true, channel: "chromium" }));
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    if (mac) await context.addInitScript(macShell, SHELL);
    await context.addInitScript(() => localStorage.setItem("life-ledger-language", "zh"));
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.url}/index.html?mode=local`, { waitUntil: "load" });
    await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
}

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
}

// Added by TKT-30, run before its changes: a saved page order (Settings) still decides the phone tabs.
for (const mac of [false, true]) {
  test(`${mac ? "Mac shell" : "Web"}: a saved page order decides the phone tabs`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    await page.evaluate(() => localStorage.setItem("life-ledger-nav-order",
      JSON.stringify(["ledger", "review", "timeline", "today", "week", "longrange"])));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
    assert.deepEqual(await visibleButtons(page, ".main-nav > .nav-item"), ["ledger:记账", "review:复盘", "timeline:时间轴", "today:今日", "more:更多"]);
  }));
}
