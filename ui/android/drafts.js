// The stored drafts of the Android forms (contract capture-draft): one row per form, under
// life-ledger-android-draft-<form>. When to read, write and remove them is ./draft-session.js.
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
  opening ||= new Promise((resolve, reject) => {
    const request = indexedDB.open(database(), 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      request.result.onclose = () => { opening = null; };
      resolve(request.result);
    };
    request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
}

// work(store) returns the request whose result is wanted. Resolves once the transaction is complete.
const run = (mode, work) => open().then(db => new Promise((resolve, reject) => {
  const transaction = db.transaction(STORE, mode, { durability: "strict" });
  let request;
  transaction.oncomplete = () => resolve(request.result);
  transaction.onabort = () => reject(transaction.error || new Error("draft-not-stored"));
  request = work(transaction.objectStore(STORE));
  if (mode === "readwrite") transaction.commit?.();
}));
const done = () => true;
const failed = () => false;
const CLEAR_WAIT_MS = 5000;


/** read rejects when the row cannot be read; put and remove resolve false when the device did not take them. */
export const drafts = {
  read: form => run("readonly", store => store.get(draftKey(form))),
  put: (form, row) => run("readwrite", store => store.put(row, draftKey(form))).then(done, failed),
  remove: form => run("readwrite", store => store.delete(draftKey(form))).then(done, failed),
};

/**
 * Every draft on this device goes: the one way to do it ("clear this device", contract retention). Writes already
 * sent land first (transactions over one store keep their order). Never rejects; false when the device did not do it
 * or has not answered in time. It may be called again, also at once.
 */
// Call it only while no draft session exists: on the welcome page, or at start-up after a reload.
export function clearDrafts() {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, CLEAR_WAIT_MS, false); });
  return Promise.race([run("readwrite", store => store.clear()).then(done, failed), late]).finally(() => clearTimeout(timer));
}
