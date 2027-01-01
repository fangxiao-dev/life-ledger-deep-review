// Pictures and music for the opening quote of the phone app. Every edition stores what a media backup brings along,
// on this device only and apart from the day photos: they are never uploaded and never count as photos of a day.
// Bytes, not Blobs: WebKit refuses Blobs in IndexedDB in some modes (see photo-media.js).
import { sameBytes } from "./media-store.js";

const DATES = { image: "__splash_image__", audio: "__splash_audio__" };

const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open(`life-ledger-splash-media${globalThis.LifeLedgerStorageSuffix || ""}`, 1);
  request.onupgradeneeded = () => request.result.createObjectStore("media", { keyPath: "id" });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function run(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("media", mode), request = work(tx.objectStore("media"));
    tx.oncomplete = () => resolve(request.result);
    // The request's own error first: a transaction names it only once it is given up, and a full store is then lost.
    tx.onerror = tx.onabort = event => reject(event?.target?.error || tx.error || new Error("Local media storage failed"));
  }).finally(() => db.close());
}

// Records: { id, kind: "image" | "audio", name, contentType, bytes, width, height, createdAt }, oldest first.
export async function list() {
  return (await run("readonly", store => store.getAll())).sort((a, b) => a.createdAt - b.createdAt);
}
export const count = () => run("readonly", store => store.count());
export const put = record => run("readwrite", store => store.put(record));
export const remove = id => run("readwrite", store => store.delete(id));

// The same without the bytes, one record in memory at a time; `size` is undefined for a record that lost them.
export async function entries() {
  const found = [];
  await run("readonly", store => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const { bytes, ...row } = cursor.value;
      found.push({ ...row, size: bytes?.byteLength });
      cursor.continue();
    };
    return request;
  });
  return found.sort((a, b) => a.createdAt - b.createdAt);
}
// A Blob, or null when there is no such file; any other failure throws.
export async function read(id) {
  const record = await run("readonly", store => store.get(id));
  return record?.bytes ? new Blob([record.bytes], { type: record.contentType }) : null;
}
// The same as the stored ArrayBuffer, for writing it on without a Blob beside it.
export const bytes = async id => (await run("readonly", store => store.get(id)))?.bytes || null;
export const has = id => run("readonly", store => store.count(id));
// Only adds, in one transaction: "added", "same" (already here with these bytes) or "different" (the id holds other
// bytes, which stay).
export async function restore(photo, blob) {
  const kind = photo.date === DATES.audio ? "audio" : "image";
  const record = {
    id: photo.backupId, kind, name: String(photo.name || `restored-${kind}`).slice(0, 80), contentType: photo.contentType,
    bytes: await blob.arrayBuffer(), width: Number(photo.width) || 0, height: Number(photo.height) || 0,
    createdAt: Number(photo.createdAt) || Date.now(),
  };
  let kept;
  await run("readwrite", store => {
    const found = store.get(record.id);
    found.onsuccess = () => { kept = found.result; if (!kept) store.add(record); };
    return found;
  });
  if (!kept) return "added";
  return await sameBytes(new Blob([kept.bytes]), blob) ? "same" : "different";
}
