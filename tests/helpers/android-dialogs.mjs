// R15: every old dialog stays inside what the system bars leave, and each of its controls can be scrolled to by
// hand and hit there. Used by the two android-dialogs-*.browser.test.mjs files (one took too long).
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright } from "../playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./android-dist.mjs";
import { onAndroid, openTab, ready } from "./android-page.mjs";
import { fontsLoaded } from "./fonts.mjs";

export const skip = !hasPlaywright;
const TOP = 52;

// Scrolls only what a finger can scroll (scrollIntoView would also move clipped boxes), then hit-tests.
const unreachable = (page, selector, bounds) => page.evaluate(async ([selector, { top, bottom, right }]) => {
  const root = document.querySelector(selector);
  await Promise.all(root.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
  const controls = [...root.querySelectorAll("button, input:not([type=hidden]), select, textarea")].filter(node =>
    !node.disabled && node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && node.getBoundingClientRect().width > 4);
  const missed = [];
  for (const node of controls) {
    // A sticky footer covers one end of its scroller, so try the control at either end and in the middle.
    let box, hit, reached = false;
    for (const place of ["end", "start", "middle"]) {
      for (let at = node.parentElement; at && root.contains(at); at = at.parentElement) {
        if (!/auto|scroll/.test(getComputedStyle(at).overflowY)) continue;
        const own = node.getBoundingClientRect(), frame = at.getBoundingClientRect();
        if (place === "end") at.scrollTop += own.bottom - Math.min(frame.bottom, innerHeight - bottom);
        else if (place === "start") at.scrollTop += own.top - Math.max(frame.top, top);
        else at.scrollTop += (own.top + own.bottom) / 2 - (Math.max(frame.top, top) + Math.min(frame.bottom, innerHeight - bottom)) / 2;
      }
      box = node.getBoundingClientRect();
      hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      reached = box.top >= top - 1 && box.bottom <= innerHeight - bottom + 1 && box.left >= -1 && box.right <= innerWidth - right + 1
        && (node.contains(hit) || Boolean(hit?.closest("label")?.contains(node)));
      if (reached) break;
    }
    if (!reached) {
      missed.push(`${node.id || node.className || node.tagName} ${node.textContent.trim().slice(0, 12)} [${Math.round(box.top)}..${Math.round(box.bottom)}, ${Math.round(box.right)}] under ${hit?.tagName}.${hit?.className}`);
    }
  }
  return { count: controls.length, missed, state: `open=${root.open} opacity=${getComputedStyle(root).opacity} all=${root.querySelectorAll("button, input, select").length}` };
}, [selector, bounds]);

const press = (page, selector) => page.locator(selector).first().dispatchEvent("click");
const show = selector => page => page.evaluate(s => document.querySelector(s).showModal(), selector);
// [selector, the tab it is opened from, how]. Those without a way in on the phone are opened directly.
const DIALOGS = [
  ["#moodReasonDialog", "today", page => press(page, '#todayView [data-mood="很好"]')],
  ["#focusDialog", "today", page => press(page, "#openFocusTimer")],
  ["#journalPopout", "today", page => press(page, "#journalPopoutButton")],
  ["#tcSettings", "today", async page => { await press(page, "#tcEditToggle"); await page.locator("#todayView.tc-editing, .tc-bar:not([hidden])").first().waitFor(); await press(page, "#todayView .tc-card:not([hidden]) .tc-gear"); }],
  ["#tcLibrary", "today", async page => { await press(page, "#tcEditToggle"); await press(page, ".tc-bar .tc-add-btn"); }],
  ["#habitDialog", "habits", page => press(page, "#addHabitButton")],
  ["#reminderDialog", "habits", page => press(page, "#habitReminderCard")],
  ["#settingsDialog", "today", page => press(page, ".ll-android-gear")],
  ["#exportDialog", "today", async page => { await press(page, ".ll-android-gear"); await press(page, "#settingsBackup"); }],
  ["#modeDialog", "today", async page => { await press(page, ".ll-android-gear"); await press(page, "#settingsSwitchMode"); }],
  ...["#profileDialog", "#dayPlanDialog", "#calendarSettingsDialog", "#voiceReflectionDialog", "#cloudbaseAuthDialog"]
    .map(selector => [selector, "today", show(selector)]),
  ["#moneySheetRoot .money-sheet", "ledger", page => press(page, "#ledgerView [data-money-add]")],
  ["#moneyImportSheetRoot .money-sheet", "ledger", page => press(page, "#ledgerView [data-money-import]")],
  // The wide form of the import sheet appears once a file is read; the same rules apply from the class alone.
  ["#moneyImportSheetRoot .money-sheet-wide", "ledger", async page => {
    await press(page, "#ledgerView [data-money-import]");
    await page.locator("#moneyImportSheetRoot .money-sheet").evaluate(node => node.classList.add("money-sheet-wide"));
  }],
  [".today-ledger-sheet-panel", "today", page => press(page, '#todayView [data-card="spending"] .tc-card-hit')],
];

// [width, height, bottom inset, right inset] per size.
export function everyControlReachable(sizes) {
  before(assertAndroidDistFresh);
  for (const [width, height, bottom, right] of sizes) {
    test(`R15: ${width}x${height}: every control of the old dialogs can be reached`, { skip }, () => onAndroid(async (page, { url }) => {
      const failures = [];
      for (const [selector, tab, open] of DIALOGS) {
        // Fictional sample records, so that lists have something in them; a fresh page for each dialog.
        await page.goto(`${url}/?local-preview=demo-showcase-v1`);
        await ready(page);
        await fontsLoaded(page);
        await page.evaluate(values => {
          for (const [name, value] of Object.entries(values)) document.documentElement.style.setProperty(name, value);
        }, { "--ll-safe-top": `${TOP}px`, "--mobile-nav-safe-bottom": `${bottom}px`, "--ll-safe-right": `${right}px` });
        try {
          await openTab(page, tab);
          await open(page);
          // Until a control is there to be seen: some dialogs fill and fade in after opening.
          await page.waitForFunction(s => [...document.querySelectorAll(`${s} :is(button, input, textarea, select)`)]
            .some(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })), selector, { timeout: 5000 });
          await page.waitForTimeout(400);
          const { count, missed, state } = await unreachable(page, selector, { top: TOP, bottom, right });
          if (!count) failures.push(`${selector}: no control (${state})`);
          failures.push(...missed.map(line => `${selector}: ${line}`));
        } catch (error) {
          failures.push(`${selector}: ${error.message.split("\n")[0]}`);
        }
      }
      assert.deepEqual(failures, []);
    // Reduced motion: some dialogs restart their entrance after opening, and are invisible at its start.
    }, { width, height, init: 'localStorage.setItem("life-ledger-android-display-v1", JSON.stringify({ reducedMotion: true }));' }));
  }
}
