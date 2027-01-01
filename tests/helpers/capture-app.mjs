// Shared by the android-capture-app and -feel browser tests: the wired product with a faked bridge and record writes
// that can be failed or held, and the steps on its panel.
import assert from "node:assert/strict";
import { hasPlaywright } from "../playwright-resolve.mjs";
import { nativeBridge, onAndroid, toMoney } from "./android-page.mjs";

export const skip = !hasPlaywright;

// Records every native call, answers the clipboard from window.__clipboard, and notes any old entry sheet opening.
export function probes() {
  window.__calls = [];
  const invoke = window.__TAURI__.core.invoke;
  window.__TAURI__.core.invoke = async (command, args) => {
    window.__calls.push([command, args?.kind]);
    return command === "android_clipboard_text" ? { text: window.__clipboard ?? "" } : invoke(command, args);
  };
  window.__oldSheets = 0;
  new MutationObserver(() => {
    if (document.querySelector("#moneySheetRoot.money-open form input[name=amount], .today-ledger-sheet.is-open")) window.__oldSheets += 1;
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
}

// window.__fail = n aborts the next n record writes; __hold keeps one unfinished until it is false (or "abort").
export function disk() {
  window.__fail = 0;
  window.__hold = false;
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (window.__fail > 0) { window.__fail -= 1; this.transaction.abort(); return undefined; }
    const request = put.apply(this, args);
    const store = this;
    const keep = () => {
      if (window.__hold === "abort") store.transaction.abort();
      else if (window.__hold) store.get("none").onsuccess = keep;
    };
    keep();
    return request;
  };
}

export const INIT = `(${nativeBridge})(); (${probes})(); (${disk})();`;

export const app = (run, { display, ...options } = {}) => () => onAndroid(async (page, extra) => {
  await page.clock.setFixedTime(new Date("2026-11-25T12:00:00"));
  if (display) await page.evaluate(value => localStorage.setItem("life-ledger-android-display-v1", value), JSON.stringify(display));
  await reload(page);
  await run(page, extra);
}, { init: INIT, ...options });

// Not the helper's ready(): it waits for habit cards, and the fixed clock is before the day the fixture's habits start.
export const reload = async page => {
  await page.reload();
  await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && document.querySelector(".ll-android-nav .kit-add"));
};

export const sheet = page => page.locator(".ll-money-sheet");

// Not the ones that never end: Today's ring turns for good once every habit is done.
export const settle = page => page.evaluate(() => Promise.all(document.getAnimations()
  .filter(animation => animation.effect.getComputedTiming().endTime !== Infinity).map(animation => animation.finished.catch(() => {}))));

export async function opened(page) { await sheet(page).waitFor(); await settle(page); }

export const closed = page => sheet(page).waitFor({ state: "detached" });

export async function plus(page) { await page.locator(".ll-android-nav .kit-add").click(); await opened(page); await toMoney(page); }

export const back = async page => { await page.waitForFunction(() => window.backListeners() === 1); return page.evaluate(() => window.pressBack()); };

export const amount = page => page.locator(".ll-money-number").textContent();

export const save = page => page.locator(".kit-key-confirm").click();

export const chip = page => page.locator(".ll-money-chips [data-selected]").textContent();

export async function closePanel(page) { await back(page); await closed(page); }

export const reads = page => page.evaluate(() => window.__calls.filter(call => call[0] === "android_clipboard_text").length);

// Where the three parts of the page are, and what is set on them.
export const behind = page => page.evaluate(() => ({
  parts: [".ll-android-bar", ".main-content", ".ll-android-nav"].map(selector => {
    const node = document.querySelector(`.ll-android > ${selector}`);
    const box = node.getBoundingClientRect();
    return { box: [box.left, box.top, box.width, box.height].map(Math.round), scale: getComputedStyle(node).transform, inline: node.style.cssText };
  }),
  scroll: window.scrollY, container: getComputedStyle(document.querySelector(".ll-android")).transform,
}));

export const pause = page => page.waitForTimeout(250); // past the library's 80 ms

export const shows = async (page, digits) => { await pause(page); assert.equal(await amount(page), digits); };
