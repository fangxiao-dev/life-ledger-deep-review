// Shared by the android-capture-photo browser tests: the photo control on the product, the real photo library on disk,
// and ways to make a write, a removal or a decode fail or wait.
import { settle } from "./capture-app.mjs";
import { dialog } from "./capture-mood.mjs";
import { picture } from "./png.mjs";

export const attached = page => page.locator(".ll-photo-attached");
export const addButton = page => page.locator(".ll-photo-add");
export const dateButton = page => page.locator(".ll-mood-head button");
export const locked = page => page.locator(".ll-mood-locked");
export const photoSheet = page => page.locator(".ll-mood-sub");
export const photoError = page => page.locator(".ll-photo-error");
export const pick = page => page.setInputFiles(".ll-mood input[type=file]", picture);
export const attach = async page => { await pick(page); await attached(page).waitFor(); };

// The library as it is on disk: [date, backupId].
export const library = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open("life-ledger-photos", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("photos", { keyPath: "id" }).createIndex("date", "date");
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const all = open.result.transaction("photos").objectStore("photos").getAll();
    all.onsuccess = () => { open.result.close(); resolve(all.result.map(row => [row.date, row.backupId])); };
  };
}));

// Photos another place put on a day.
export const put = (page, date, ids) => page.evaluate(([day, list]) => new Promise((resolve, reject) => {
  const open = indexedDB.open("life-ledger-photos", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("photos", { keyPath: "id" }).createIndex("date", "date");
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const transaction = open.result.transaction("photos", "readwrite");
    list.forEach(id => transaction.objectStore("photos").add({ id, backupId: id, date: day, bytes: new ArrayBuffer(1), type: "image/png", createdAt: 1 }));
    transaction.oncomplete = () => { open.result.close(); resolve(); };
  };
}), [date, ids]);

// The next write of the record fails; the drafts and the photos are written.
export const failRecord = page => page.evaluate(async () => {
  await window.LifeLedgerStateStore.flush();
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === "drafts") return original.apply(this, args);
    IDBObjectStore.prototype.put = original;
    this.transaction.abort();
    return undefined;
  };
});

// Removing from the photo library fails until window.__allowRemoval().
export const failRemoval = page => page.evaluate(() => {
  const original = IDBObjectStore.prototype.delete;
  window.__allowRemoval = () => { IDBObjectStore.prototype.delete = original; };
  IDBObjectStore.prototype.delete = function (...args) {
    const request = original.apply(this, args);
    if (this.name === "photos") this.transaction.abort();
    return request;
  };
});

// Pictures are not decoded until window.__release().
export const holdPictures = page => page.evaluate(() => {
  const original = window.createImageBitmap;
  const gate = new Promise(resolve => { window.__release = resolve; });
  window.createImageBitmap = async (...args) => { await gate; return original(...args); };
});

export const remove = async page => {
  await attached(page).click();
  await settle(page);
  await photoSheet(page).locator("[data-action=remove]").click();
  await dialog(page).locator("[data-kit=ok]").click();
  await dialog(page).waitFor({ state: "detached" });
};
