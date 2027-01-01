// Shared by the android-capture-draft and -draft-kept browser tests: the steps on the panel and the ways to hold or
// fail a read or a write.
import { hasPlaywright } from "../playwright-resolve.mjs";
import { nativeBridge, onAndroid, toMoney } from "./android-page.mjs";

export const skip = !hasPlaywright;

export const ready = page => page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && document.querySelector(".ll-android-nav .kit-add"));

export const sheet = page => page.locator(".ll-money-sheet");

export const plus = async page => { await page.locator(".ll-android-nav .kit-add").click(); await sheet(page).waitFor(); await toMoney(page); };

export const amount = page => page.locator(".ll-money-number").textContent();

export const note = page => page.locator("[data-money-note]");

export const toast = (page, words) => page.getByText(words).first().waitFor();

export const app = run => () => onAndroid(run, { init: nativeBridge });

// Keeps the drafts' read transaction open while window.__holdRead is set; with form, only that form's.
export const holdRead = form => {
  const get = IDBObjectStore.prototype.get;
  window.__holdRead = true;
  IDBObjectStore.prototype.get = function (...args) {
    const request = get.apply(this, args);
    const store = this;
    const keep = () => { if (window.__holdRead) store.count().onsuccess = keep; };
    if (this.name === "drafts" && (!form || String(args[0]).endsWith(`-${form}`))) keep();
    return request;
  };
};

export const answer = page => page.evaluate(() => { window.__holdRead = false; });

// Android's Back: unlike Escape it needs no focus inside the panel.
export async function closePanel(page) {
  await page.evaluate(() => window.pressBack());
  await sheet(page).waitFor({ state: "detached" });
}

export async function leaveDraft(page, keys) {
  await plus(page);
  await page.keyboard.type(keys);
  await closePanel(page);
}

export async function saveEntry(page) {
  await page.locator("[data-money-save]").click();
  await sheet(page).waitFor({ state: "detached" });
}

export const booked = page => page.evaluate(() => window.LifeLedgerData.read().ledger.transactions.map(entry => entry.amountMinor));

// A sheet still sliding in is not where its parts will be: a tap at them would land beside it and close it.
export const settled = page => page.waitForTimeout(600);
