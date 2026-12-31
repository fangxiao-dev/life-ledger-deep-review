// Reads and writes the drafts database of ui/android/drafts.js from a test, closing it again each time.
const access = (page, form, write) => page.evaluate(([key, value]) => new Promise((resolve, reject) => {
  const open = indexedDB.open("life-ledger-drafts", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("drafts");
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const transaction = db.transaction("drafts", value === undefined ? "readonly" : "readwrite");
    const store = transaction.objectStore("drafts");
    const request = value === undefined ? store.get(key) : value === null ? store.delete(key) : store.put(value, key);
    transaction.oncomplete = () => { db.close(); resolve(request.result ?? null); };
    transaction.onabort = () => { db.close(); reject(transaction.error); };
  };
}), [`life-ledger-android-draft-${form}`, write]);

export const readDraft = (page, form = "money") => access(page, form);
export const putDraft = (page, form, record) => access(page, form, record);
export const deleteDraft = (page, form = "money") => access(page, form, null);
