// The temporary file of a web export, in the browser's private file system (ui/media-export.js). It holds the user's
// photos, so it is deleted as soon as nothing needs it. Each export has its own file and holds a Web Lock of that name
// while the file is needed: another window's cleaner leaves it alone, and a closed window's file is anyone's to delete.
import { onClear } from "./replace-records.js";

const FOLDER = "life-ledger-export";
const KEEP_MS = 5 * 60 * 1000; // a download may still be reading
const downloading = new Set(); // drop() of each file of this window whose download has started

let preparing = null; // of the export with photos this window is preparing
export const startExport = () => (preparing = new AbortController());
// why: "signed-out" when the app noticed that, else nothing.
export const cancelExport = why => preparing?.abort(why);

const able = () => Boolean(globalThis.navigator?.locks && navigator.storage?.getDirectory);
const folder = async create => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create });
const hold = name => new Promise((held, failed) => {
  navigator.locks.request(name, () => new Promise(release => held(release))).catch(failed);
});

// null when there is no private file system to write to, or not room for `bytes` (what is known of the size).
export async function openTemp(bytes) {
  if (!able()) return null;
  try {
    const { quota, usage = 0 } = await navigator.storage.estimate();
    if (quota > 0 && quota - usage < bytes) return null;
  } catch { /* no estimate: writing tells */ }
  const name = `export-${crypto.randomUUID()}`;
  let release, writable, timer;
  const drop = async () => {
    clearTimeout(timer);
    downloading.delete(drop);
    await writable?.abort().catch(() => {}); // already closed
    try { await (await folder(false)).removeEntry(name); }
    catch (error) { if (error.name !== "NotFoundError") console.warn("Temporary export file stays for the next cleaning", error); }
    finally { release(); }
  };
  try {
    release = await hold(name);
    const handle = await (await folder(true)).getFileHandle(name, { create: true });
    if (!handle.createWritable) { await drop(); return null; }
    writable = await handle.createWritable();
    let end = 0;
    return {
      // Resolves with where the bytes are in the file of close().
      async add(data) { await writable.write(data); return [end, end += data.size ?? data.byteLength]; },
      async close() { await writable.close(); return handle.getFile(); },
      // The download has started.
      keep() { downloading.add(drop); timer = setTimeout(drop, KEEP_MS); },
      drop,
    };
  } catch (error) {
    console.warn("No temporary export file", error);
    if (release) await drop();
    return null;
  }
}

// Deletes every file no window holds; one that a download may still be reading stays for its own timer. Rejects when
// one could not be removed.
export async function sweepExports() {
  if (!able()) return;
  // A private window of WebKit offers a file system it cannot open: nothing was ever written there.
  const root = await navigator.storage.getDirectory().catch(() => null);
  if (!root) return;
  const files = await root.getDirectoryHandle(FOLDER, { create: false }).catch(error => { if (error.name === "NotFoundError") return null; throw error; });
  if (!files) return;
  const names = [];
  for await (const name of files.keys()) names.push(name);
  let failed;
  for (const name of names) {
    // A browser's half-written copy ("<name>.crswap") belongs to whoever holds <name>.
    await navigator.locks.request(name.split(".")[0], { ifAvailable: true }, lock => lock && files.removeEntry(name))
      .catch(error => { if (error.name !== "NotFoundError") failed = error; });
  }
  if (failed) throw failed;
}
// For "Clear this device" and a sign-out: this window's export is cancelled, and its downloading files go too.
export async function clearExports(why) {
  cancelExport(why);
  await Promise.all([...downloading].map(drop => drop()));
  await sweepExports();
}
onClear(clearExports);
