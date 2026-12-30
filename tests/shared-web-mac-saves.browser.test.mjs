// What Web and the Mac app do today when records are loaded and saved (S-shared, R22), pinned before the Android
// shell work. Recorded as is, defects included; nothing here asks Web to change.
import test from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { onPhone } from "./helpers/web-mac.mjs";

const STARTERS = ["exercise", "reading", "sleep2330", "hydration", "meditation", "deepwork", "language", "strength"];
const habitIds = page => page.evaluate(() => window.LifeLedgerData.read().habits.map(habit => habit.id));
const stored = page => page.evaluate(async () => {
  await window.LifeLedgerStateStore.flush();
  return window.LifeLedgerStateStore.getItem("life-ledger-v1");
});

function brokenRecord() {
  localStorage.setItem("life-ledger-v1", '{"habits":[{"id":"h-a"');
}

// No IndexedDB and a full localStorage: the load's own write-back (starter pack marker) fails.
function fullStorage() {
  Object.defineProperty(window, "indexedDB", { value: undefined });
  localStorage.setItem("life-ledger-v1", JSON.stringify({
    habits: [{ id: "h-a", name: "习惯 A", icon: "target", color: "sage", active: true, versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", scheduleTime: "", periodTarget: null, countsTowardDaily: true, effectiveDate: "2026-01-01" }] }],
    logs: {},
  }));
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (key === "life-ledger-v1") throw new DOMException("full", "QuotaExceededError");
    return setItem.call(this, key, value);
  };
}

for (const mac of [false, true]) {
  const edition = mac ? "Mac shell" : "Web";

  // Known defect (spec 2.2 of the Android package; core/store.js loadState): an unreadable record looks like no
  // record, and the next save replaces the original with the starter workspace.
  test(`${edition}: an unreadable record opens as the starters and the next save overwrites it`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    assert.deepEqual(await habitIds(page), STARTERS);
    assert.equal(await stored(page), '{"habits":[{"id":"h-a"', "loading alone does not write");
    await page.evaluate(() => window.LifeLedgerData.update(data => { data.reviews["2026-01"] = "条目 1"; }));
    assert.deepEqual(JSON.parse(await stored(page)).habits.map(habit => habit.id), STARTERS);
  }, brokenRecord));

  test(`${edition}: a failed write-back on load keeps what was read`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    assert.deepEqual(await habitIds(page), ["h-a"]);
    assert.equal(await page.evaluate(() => window.LifeLedgerStateStore.backend), "localStorage");
    assert.equal(JSON.parse(await stored(page)).meta, undefined, "the stored record is untouched");
  }, fullStorage));

  test(`${edition}: focus settings are saved by the timer dialog and the quick presets`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    // Current state: public/v202.css hides the panel holding the presets and the settings button
    // (#focusToolPanel), so no visible control leads to these saves. Their handlers are pinned by event.
    await page.locator('[data-quick-focus-preset="deep"]').dispatchEvent("click");
    assert.deepEqual(await page.evaluate(() => { const s = window.LifeLedgerData.read().focusSettings; return [s.preset, s.focusMinutes, s.breakMinutes]; }), ["deep", 50, 10]);
    await page.locator("#openFocusTimer").dispatchEvent("click");
    await page.fill("#focusCustomLabel", "条目 1");
    await page.click('[data-focus-preset="custom"]');
    await page.fill("#focusMinutes", "40");
    await page.fill("#focusBreakMinutes", "8");
    for (const box of ["#focusSound", "#focusNotify", "#focusWakeLock"]) await page.uncheck(box);
    await page.click("#focusPrimary");
    assert.deepEqual(JSON.parse(await stored(page)).focusSettings,
      { preset: "custom", focusMinutes: 40, breakMinutes: 8, defaultTopic: "条目 1", sound: false, notify: false, wakeLock: false });
  }));

  test(`${edition}: quote settings are saved, and switching back keeps the list`, { skip: !hasPlaywright }, () => onPhone(mac, async page => {
    // The top bar button is hidden at phone width; the dialog and its saving are the same.
    await page.locator("#settingsButton").dispatchEvent("click");
    await page.selectOption("#quoteModeSelect", "custom");
    await page.fill("#customQuotesText", "条目 1——习惯 A\n条目 2");
    await page.locator("#customQuotesText").blur();
    const items = [{ text: "条目 1", source: "习惯 A" }, { text: "条目 2", source: "" }];
    assert.deepEqual(JSON.parse(await stored(page)).quoteSettings, { mode: "custom", items });
    await page.selectOption("#quoteModeSelect", "auto");
    assert.deepEqual(JSON.parse(await stored(page)).quoteSettings, { mode: "auto", items });
  }));
}
