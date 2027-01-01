// A .llmedia export: the media the records refer to, and the file with them. Only reads the stores.
import { tr } from "./i18n.js";
import { pageState } from "./page.js";
import { showToast } from "./toast-store.js";
import { isoDate } from "../core/model.js";
import { openTemp } from "./export-temp.js";
import { imageRefs, listImages, readImage } from "./insight-media.js";
import { isMediaId } from "./media-store.js";
import { reasonOf } from "./media-restore.js";
import * as splashMedia from "./splash-media.js";
import { wallStores } from "./wall-store.js";

// Measured: building a 400 MiB export in memory took WebKit about 700 MiB more.
export const MEMORY_WARN_BYTES = 300 * 1024 * 1024;
const SPLASH = { image: "__splash_image__", audio: "__splash_audio__" };

// What goes into the file with `backup`: for all history every picture the records refer to, for a month its day
// photos. Each entry brings read() (a Blob, or null when the file is not there), `size` when it is known beforehand,
// `stored` when that Blob is one the browser reads back from disk, and for files stored as bytes data(), which needs no
// Blob. Anything that cannot be listed or read throws.
export async function collectMedia(backup, wait = work => work) {
  const photos = pageState.photoMemories, { start, end } = backup.range;
  const entries = (await wait(start ? photos.listEntries(start, end) : photos.listEntries()))
    .map(row => ({ ...row, kind: "day", read: () => photos.readPhoto(row.id), data: () => photos.readPhotoData(row.id) }));
  if (start) return entries;
  for (const [wall, files] of Object.entries(wallStores)) {
    for (const row of (await wait(files.list())).items) {
      entries.push({
        kind: "wall", date: "__wall__", wall, id: row.id, name: row.name, contentType: row.type, createdAt: row.created,
        x: row.x ?? 50, y: row.y ?? 50, size: row.size, stored: Boolean(row.local), read: () => files.read(row),
      });
    }
  }
  const cloud = wallStores.wall.cloudOn();
  for (const { id, expired, size, type } of await wait(insightPictures(backup.data))) {
    entries.push({
      kind: "insight", date: "__insight__", id, expired, createdAt: 0, stored: !cloud, size,
      contentType: cloud ? "" : type || "image/jpeg", read: () => readImage(id),
    });
  }
  const quote = await wait(splashMedia.entries());
  for (const row of quote) {
    entries.push({ ...row, kind: "splash", backupId: row.id, date: SPLASH[row.kind], read: () => splashMedia.read(row.id), data: () => splashMedia.bytes(row.id) });
  }
  // The picture and music chosen in the settings are referred to as well. One that is not here holds no memory.
  const chosen = backup.preferences?.values?.androidSplash;
  for (const id of new Set([chosen?.activeImageId, chosen?.activeAudioId])) {
    if (id && !quote.some(row => row.id === id)) entries.push({ kind: "splash", id, stored: true, read: async () => null });
  }
  return entries;
}
// The insight pictures of a file. On this device every stored one goes, also those no record names any more ("Clear
// this device" keeps them), and one that is named and not stored is listed too, to be counted as missing. In the cloud:
// what the records name.
async function insightPictures(data) {
  const refs = imageRefs(data.insights);
  if (wallStores.wall.cloudOn()) return refs;
  const here = new Map((await listImages()).filter(row => row.size !== undefined && isMediaId(row.id)).map(row => [row.id, row]));
  const named = new Set(refs.map(ref => ref.id));
  return [...refs, ...[...here.keys()].filter(id => !named.has(id)).map(id => ({ id }))].map(ref => ({ ...ref, ...here.get(ref.id) }));
}
// Made outside the loops: a closure made inside one could keep every file it has seen in memory.
const held = blob => async () => blob;
const slice = (spool, from, to) => async () => spool.file.slice(from, to);

const total = missing => Object.values(missing).reduce((sum, n) => sum + n, 0);
// A screenshot this device may have removed itself is not missing.
const lose = (missing, entry) => { if (!entry.expired) missing[entry.kind] = (missing[entry.kind] || 0) + 1; };
const mayLeaveOut = async (missing, wait) => !total(missing) || wait(window.appConfirm(tr("backup.exportMissing", { n: total(missing) })));
const progress = (run, i, n) => run.say(tr("backup.exportProgress", { i: i + 1, n }));

// Every file, read once: kept as it is, or written to the temporary file, or held in memory.
async function readFiles(entries, temp, run, wait) {
  const files = [], missing = {}, spool = {};
  for (const [i, entry] of entries.entries()) {
    progress(run, i, entries.length);
    const spooled = temp && !entry.stored;
    const data = await wait((spooled && entry.data || entry.read)());
    if (!data) { lose(missing, entry); continue; }
    const file = { ...entry, contentType: entry.contentType || data.type || "image/jpeg", size: data.size ?? data.byteLength };
    file.read = spooled ? slice(spool, ...await temp.add(data)) : held(data);
    files.push(file);
    run.signal.throwIfAborted();
  }
  spool.file = await temp?.close();
  return { files, missing };
}

// The browser's download. Resolves with what was missing, or null when the user did not want to go on.
async function downloadBundle(backup, entries, name, download, run, wait) {
  const inMemory = entries.filter(entry => !entry.stored);
  const bytes = inMemory.reduce((sum, entry) => sum + (entry.size || 0), 0);
  // Only the cloud lists files without their size; on this device such a row has no file.
  const unknown = wallStores.wall.cloudOn() && inMemory.some(entry => entry.size === undefined);
  let temp = inMemory.length ? await openTemp(bytes) : null;
  try {
    let read;
    while (!read) {
      // A month has no smaller way to offer.
      if (!temp && !backup.range.start && (unknown || bytes > MEMORY_WARN_BYTES) && !await wait(window.appConfirm(tr("backup.exportMemory")))) return null;
      try {
        read = await readFiles(entries, temp, run, wait);
      } catch (error) {
        if (!temp || error.name !== "QuotaExceededError") throw error;
        await temp.drop();
        temp = null;
      }
    }
    if (!await mayLeaveOut(read.missing, wait)) return null;
    const blob = await window.LifeLedgerMediaBackup.createBundle(backup, read.files, undefined, read.missing);
    run.signal.throwIfAborted();
    download(blob, name);
    temp?.keep();
    temp = null;
    return read.missing;
  } finally {
    await temp?.drop();
  }
}

// The native picker of the Mac app and Android: one file in memory at a time, sizes known before the first byte.
async function writeNative(backup, entries, name, bridge, run, wait) {
  const missing = {}, present = [];
  for (const entry of entries) {
    if (entry.size === undefined) lose(missing, entry);
    else present.push(entry);
  }
  if (!await mayLeaveOut(missing, wait)) return null;
  const picked = await bridge.pickExport(name, "application/octet-stream");
  if (picked?.cancelled || !picked?.uri) return null;
  let sink;
  try {
    run.signal.throwIfAborted();
    sink = await globalThis.LifeLedgerCore.backup.androidWriteSink(bridge, picked.uri, window.LifeLedgerMediaBackup.STREAM_CHUNK_BYTES);
    const files = present.map((entry, i) => ({ ...entry, read: () => { progress(run, i, present.length); return wait(entry.read()); } }));
    await window.LifeLedgerMediaBackup.writeBundle({ write: chunk => { run.signal.throwIfAborted(); return sink.write(chunk); } }, backup, files, undefined, missing);
    run.signal.throwIfAborted();
    await sink.close();
    return missing;
  } catch (error) {
    // Only the Mac can take the file back; elsewhere what was begun stays, half written.
    run.incomplete = !bridge.abortWrite;
    throw error;
  } finally {
    // Does nothing after close(). Without a writer yet, the Mac has opened its file all the same.
    await (sink ? (sink.abort || sink.close)() : bridge.abortWrite?.(picked.uri))?.catch(() => {});
  }
}

// A cancel does not wait for a read, a download or a question that is still open. Each wait listens for itself and lets
// go when its work settles: one promise raced every time would keep every result, so every file, until the export ends.
const abortable = signal => work => new Promise((resolve, reject) => {
  const stop = () => reject(signal.reason);
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });
  Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
});

// run: { signal, say(progress text), incomplete: set when a half-written file is left }. bridge: the native chunk
// bridge, or null for a download through download(blob, name).
export async function exportMediaBackup(backup, run, { bridge, download }) {
  const wait = abortable(run.signal);
  run.signal.throwIfAborted();
  const entries = await collectMedia(backup, wait);
  const { start } = backup.range;
  const name = `life-ledger-${start ? `media-${start.slice(0, 7)}` : "complete"}-${isoDate(new Date())}.llmedia`;
  const missing = bridge ? await writeNative(backup, entries, name, bridge, run, wait)
    : await downloadBundle(backup, entries, name, download, run, wait);
  if (!missing) return;
  if (total(missing)) showToast(tr("backup.exportedWithout", { n: total(missing) }), { duration: 4500 });
  else showToast(tr("toast.exported"));
}

// Why no file was made, in the words of an export.
const REASONS = { mediaSignedOut: "exportSignedOut", mediaOffline: "exportOffline", mediaCloudFull: "exportCloudFull", mediaWallFirst: "exportWallFirst", deviceFull: "deviceFull", siteFull: "siteFull" };
export const signedOut = error => reasonOf(error || {}) === "mediaSignedOut";
export function exportErrorText(error) {
  if (String(error?.message || error).includes("disk-full")) return tr("backup.diskFull");
  const reason = error?.code === "WALL_NOT_PULLED" ? "mediaWallFirst" : reasonOf(error || {});
  return tr(`backup.${REASONS[reason] || "exportStopped"}`);
}

// The i18n keys (under "backup.") of the note on what the file of a scope holds and does not hold. "leftOutHeld" and
// "exportTakes" stand for the counts. enabled: this edition has photo backups at all.
export function leftOutKeys(scope, photos, enabled) {
  const keys = !enabled ? ["leftOutNever"]
    : scope !== "all" ? [photos ? "leftOutMonth" : "leftOutPart"]
    : photos ? ["exportTakes", "leftOutComplete"] : ["leftOutAll", "leftOutHeld", "leftOutHint"];
  return scope === "all" ? keys : [...keys, "leftOutScope"];
}

// For that note: how many there are of each, only those that answer quickly.
export async function countMedia(data) {
  const quick = work => Promise.race([work().catch(() => undefined), new Promise(done => setTimeout(done, 3000))]);
  const cloud = wallStores.wall.cloudOn();
  const [day, wall, insight, splash] = await Promise.all([
    quick(() => pageState.photoMemories.countPhotos()),
    quick(async () => (await Promise.all(Object.values(wallStores).map(files => files.list()))).reduce((sum, list) => sum + list.items.length, 0)),
    // As many as the export takes.
    quick(async () => (await insightPictures(data)).filter(row => (cloud ? !row.expired : row.size !== undefined)).length),
    quick(() => splashMedia.count()),
  ]);
  return { day, wall, insight, splash };
}
