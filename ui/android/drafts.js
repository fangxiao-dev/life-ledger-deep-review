// Unsent input of the Android forms (contract capture-draft): one record per form, under life-ledger-android-draft-<form>.
// IndexedDB, not localStorage: Chromium puts localStorage on disk seconds later, and a killed app lost the last input.
//
// Every call is its own transaction, made in call order, and transactions over one store run in the order they were
// made: an earlier write never lands on top of a later one. commit() (Chrome 76+) asks for the commit at once.
// durability "strict" (the default up to Chrome 120, "relaxed" since; settable from 83) flushes to disk before
// "complete". A killed app only needs the write to have reached the system; strict also covers a power cut.
const STORE = "drafts";
// The hidden sample route keeps its own, like every other store.
const database = () => `life-ledger-drafts${globalThis.LifeLedgerStorageSuffix || ""}`;
export const draftKey = form => `life-ledger-android-draft-${form}`;

let opening = null;
function open() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(database(), 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const db = request.result;
      // Clearing this device deletes the database: let go of it, and open it again when next used.
      db.onversionchange = db.onclose = () => { db.close(); opening = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
  opening.catch(() => { opening = null; });
  return opening;
}

// work(store) returns the request whose result is wanted, if any. Resolves once the transaction is complete.
function run(mode, work) {
  return open().then(db => new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode, { durability: "strict" });
    let request;
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error || new Error("draft-not-stored"));
    request = work(transaction.objectStore(STORE));
  }));
}

/** The record, or undefined when the form has no draft. Rejects when it cannot be read. */
export const readDraft = form => run("readonly", store => store.get(draftKey(form)));

/** True once the record is on disk, false when the device could not store it. */
export const writeDraft = (form, record) => run("readwrite", store => {
  store.put(record, draftKey(form));
  store.transaction.commit?.();
}).then(() => true, () => false);

/** recordId: remove only that draft, so that one begun since stays. True once it is gone or was another. */
export const removeDraft = (form, recordId) => run("readwrite", store => {
  if (recordId === undefined) {
    store.delete(draftKey(form));
    store.transaction.commit?.();
    return;
  }
  const found = store.get(draftKey(form));
  found.onsuccess = () => { if (found.result?.recordId === recordId) store.delete(draftKey(form)); };
}).then(() => true, () => false);

/** Every draft on this device goes: "clear this device" (contract retention). */
export const dropDrafts = () => new Promise(resolve => {
  const request = indexedDB.deleteDatabase(database());
  request.onsuccess = request.onerror = request.onblocked = () => resolve();
});
