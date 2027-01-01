// Storage of the Today photo walls: what the cards show and change, and the strict access export and restore use.
import { readData, updateData } from "./data-store.js";
import { pageState } from "./page.js";
import { NS } from "./views/today-prefs.js";
import { addCloudMedia, addLocal, isMediaId, readCloudMedia } from "./media-store.js";

// The cloud record has been read: a pull brought it (the flag), or found a new account and this device's copy went up.
const cloudRead = () => globalThis.LifeLedgerCloudPulled || globalThis.LifeLedgerCore?.cloud?.syncReady();

function wallStore(id, suffix) {
  // Local edition: a tiny IndexedDB store per wall.
  const local = (() => {
    let db;
    const open = () => db ||= new Promise((ok, no) => { const r = indexedDB.open("life-ledger-wall" + suffix + NS(), 1); r.onupgradeneeded = () => r.result.createObjectStore("photos", { keyPath: "id" }); r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); db = null; }; ok(r.result); }; r.onerror = () => no(r.error); });
    const run = (mode, fn) => open().then(d => new Promise((ok, no) => { const tx = d.transaction("photos", mode), q = fn(tx.objectStore("photos")); tx.oncomplete = () => ok(q.result); tx.onerror = tx.onabort = e => no(e?.target?.error || tx.error || q.error); }));
    // One row at a time, and only its size is kept, not the file.
    const entries = async () => {
      const out = [];
      await run("readonly", s => {
        const q = s.openCursor();
        q.onsuccess = () => { const cursor = q.result; if (!cursor) return; const { blob, ...row } = cursor.value; out.push({ ...row, size: blob?.size, local: true }); cursor.continue(); };
        return q;
      });
      return out.sort((a, b) => a.created - b.created);
    };
    const read = key => run("readonly", s => s.get(key)).then(row => row?.blob || null);
    const add = ({ id, name, type, blob, created, x, y }) => addLocal(run, { id, name, type, blob, created, x, y });
    return { all: () => run("readonly", s => s.getAll()), put: row => run("readwrite", s => s.put(row)), delete: key => run("readwrite", s => s.delete(key)), entries, read, add };
  })();
  // Cloud edition (user 10/28): files in your own R2 (/api/wall/<id>), the list in the synced record (wallMedia),
  // so every device shows the same wall. The first device that opens with photos in its browser brings them up.
  const cloudOn = () => !NS() && pageState.cloudMode && pageState.cloudProvider === "cloudflare";
  const cloud = (() => {
    const blobs = new Map();
    const list = () => (Array.isArray(readData().wallMedia?.[id]) ? readData().wallMedia[id] : null);
    const writeList = rows => { updateData(data => { data.wallMedia = { ...(data.wallMedia || {}), [id]: rows.map(({ blob, ...row }) => row) }; }); };
    async function upload(row) {
      const r = await fetch(`/api/wall/${row.id}`, { method: "PUT", headers: { "content-type": row.type }, body: row.blob, credentials: "same-origin" });
      if (!r.ok) throw new Error(`upload ${r.status}`);
      blobs.set(row.id, row.blob);
    }
    async function blob(row) {
      if (blobs.has(row.id)) return blobs.get(row.id);
      const r = await fetch(`/api/wall/${row.id}`, { credentials: "same-origin" });
      if (!r.ok) throw new Error(`read ${r.status}`);
      const b = await r.blob(); blobs.set(row.id, b); return b;
    }
    return {
      list,
      async all() {
        let rows = list();
        if (!rows) {
          // Seed only after the cloud record has been read, so another device's wall is never overwritten.
          if (!globalThis.LifeLedgerCloudPulled) { files.waiting = true; return []; }
          files.waiting = false;
          const mine = (await local.all().catch(() => [])).filter(r => isMediaId(r.id) && r.blob).sort((a, b) => a.created - b.created);
          if (!mine.length) return [];
          for (const row of mine) await upload(row);
          if (!list()) writeList(mine);
          rows = list() || [];
        }
        const out = [];
        let failed = 0;
        for (const row of rows) { try { out.push({ ...row, blob: await blob(row) }); } catch { failed += 1; /* tried again below */ } }
        out.failed = failed;
        return out;
      },
      async put(row) {
        if (!(list() || []).some(r => r.id === row.id)) await upload(row);
        // The list is read after the upload, so photos synced in meanwhile are kept (M5-8).
        const rows = list() || [], known = rows.some(r => r.id === row.id);
        writeList(known ? rows.map(r => (r.id === row.id ? row : r)) : rows.concat(row));
      },
      async delete(mediaId) {
        const r = await fetch(`/api/wall/${mediaId}`, { method: "DELETE", credentials: "same-origin" });
        if (!r.ok) throw new Error(`delete ${r.status}`);
        blobs.delete(mediaId); writeList((list() || []).filter(row => row.id !== mediaId));
      },
    };
  })();
  const store = { all: () => (cloudOn() ? cloud : local).all(), put: row => (cloudOn() ? cloud : local).put(row), delete: key => (cloudOn() ? cloud : local).delete(key) };
  const shown = row => !String(row.id).startsWith("demo-"); // sample photos are never exported
  const files = {
    waiting: false, // the card asked before the cloud record was read
    cloudOn,
    cloudList: cloud.list,
    store,
    // { seeding, items }: the wall without its files; every failure throws, so it never looks like an empty wall.
    // seeding: the cloud has no list yet, and the items are this browser's photos that belong in it. One whose file
    // is missing is listed too; a caller that writes the list must leave out items whose read() returns null.
    async list() {
      if (!cloudOn()) return { seeding: false, items: (await local.entries()).filter(shown) };
      if (!cloudRead()) throw Object.assign(new Error("wall not read from the cloud yet"), { code: "WALL_NOT_PULLED" });
      const rows = cloud.list();
      // `local` says "read from this device" and only the cursor above may set it, never a synced record.
      if (rows) return { seeding: false, items: rows.filter(shown).map(({ local: _, ...row }) => row) };
      return { seeding: true, items: (await local.entries()).filter(row => isMediaId(row.id)) };
    },
    // The file of an item from list(): a Blob, or null when it really is not there.
    read: item => (item.local || !cloudOn() ? local.read(item.id) : readCloudMedia(item.id)),
    // Never overwrites. In the cloud edition only the file goes up; the caller writes wallMedia.
    add: row => (cloudOn() ? addCloudMedia(row.id, row.blob, row.type) : local.add(row)),
  };
  return files;
}

export const wallStores = { wall: wallStore("wall", ""), wall2: wallStore("wall2", "-2"), wall3: wallStore("wall3", "-3") };
