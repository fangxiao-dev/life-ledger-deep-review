// A complete .llmedia export (ui/media-export.js, ui/export-temp.js): what it takes along, what stops it and what it
// leaves behind. The stores are the real ones on an in-memory IndexedDB; the browser's private file system, its locks
// and the cloud are stand-ins. Everything is fictional.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as coreBackup from "../core/backup.js";
import { applyBackupPreferences } from "../core/preferences.js";
import { translate } from "../core/i18n.js";
import { addImage } from "../ui/insight-media.js";
import { restoreMedia } from "../ui/media-restore.js";
import { pageState } from "../ui/page.js";
import { create } from "../ui/photo-memories.js";
import { finishClear } from "../ui/replace-records.js";
import * as splashMedia from "../ui/splash-media.js";
import { toast } from "../ui/toast-store.js";
import { wallStores } from "../ui/wall-store.js";
import { clearExports, openTemp } from "../ui/export-temp.js";
import { collectMedia, countMedia, exportErrorText, exportMediaBackup, leftOutKeys, MEMORY_WARN_BYTES } from "../ui/media-export.js";
import { fakeIndexedDB } from "./helpers/fake-idb.mjs";

globalThis.window = globalThis;
await import("../core/media-backup.js");
globalThis.document = { addEventListener() {}, getElementById: () => null };
globalThis.LifeLedgerCore = {
  backup: coreBackup,
  i18n: { translate: (lang, path, vars = {}) => [path, ...Object.values(vars)].join(":") },
};
let records;
globalThis.LifeLedgerData = { read: () => records, update: change => change(records) };

const disk = fakeIndexedDB();
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bytes = (seed, length = 40) => Uint8Array.from({ length }, (_, i) => (i * 7 + seed) % 256);
const blobOf = (seed, type = "image/jpeg") => new Blob([bytes(seed)], { type });

// ---- The browser's private file system and its locks.
const files = new Map(), locks = new Set();
let faults, made;
const gone = () => new DOMException("gone", "NotFoundError");
const folder = {
  async getFileHandle(name) {
    if (!files.has(name)) files.set(name, new Blob());
    const createWritable = async () => {
      const parts = [];
      let open = true;
      return {
        write: async data => { await faults.write?.(data); parts.push(data); },
        close: async () => { open = false; files.set(name, new Blob(parts)); },
        abort: async () => { if (!open) throw new TypeError("closed"); open = false; },
      };
    };
    return { createWritable: faults.noWritable ? undefined : createWritable, getFile: async () => files.get(name) };
  },
  async removeEntry(name) { if (!files.delete(name)) throw gone(); },
  async *keys() { yield* [...files.keys()]; },
};
const fileSystem = {
  getDirectory: async () => ({ getDirectoryHandle: async (_, { create }) => { if (!made && !create) throw gone(); made = true; return folder; } }),
  estimate: async () => faults.estimate ?? { quota: faults.quota ?? 1e12, usage: 0 },
};
const lockManager = {
  async request(name, options, callback) {
    if (typeof options === "function") [callback, options] = [options, {}];
    if (locks.has(name)) { assert.ok(options.ifAvailable, "a lock nobody gives back"); return callback(null); }
    locks.add(name);
    try { return await callback({ name }); } finally { locks.delete(name); }
  },
};
Object.defineProperty(navigator, "storage", { configurable: true, get: () => faults.noStorage ? undefined : fileSystem });
Object.defineProperty(navigator, "locks", { configurable: true, get: () => faults.noLocks ? undefined : lockManager });

// ---- The cloud: what the hosted edition reads.
let cloud, requests, refuse;
globalThis.fetch = async url => {
  requests.push(url);
  const refused = refuse?.(url);
  if (refused) { if (refused instanceof Error) throw refused; return refused; }
  if (url.startsWith("/api/photos?")) return Response.json({ photos: cloud.days, more: false });
  const [, kind, id] = /^\/api\/(wall|photos)\/(.+)$/.exec(url);
  const file = cloud.files.get(id);
  if (!file) return Response.json({ code: kind === "wall" ? "WALL_NOT_FOUND" : "PHOTO_OBJECT_MISSING" }, { status: 404 });
  return new Response(file, { headers: { "content-type": file.type } });
};

// ---- The page.
let asked, answers, downloads;
window.appConfirm = async question => { asked.push(question); return answers.length ? answers.shift() : true; };
const edition = hosted => {
  pageState.cloudMode = hosted;
  pageState.cloudProvider = hosted ? "cloudflare" : "local";
  pageState.photosEnabled = true;
  globalThis.LifeLedgerCloudPulled = hosted;
  pageState.photoMemories = create({ enabled: true, storage: hosted ? "cloudflare" : "local", language: "en" });
};

beforeEach(async () => {
  disk.broken = null;
  faults = {};
  await clearExports(); // also stops the five-minute timers of the test before
  files.clear(); locks.clear(); made = false;
  edition(false);
  await Promise.all([...Object.values(wallStores).map(wall => wall.store.all()), splashMedia.list(), pageState.photoMemories.listEntries()]);
  await addImage(uuid(0), blobOf(0));
  disk.clear();
  records = {};
  asked = []; answers = []; downloads = []; requests = []; refuse = null;
  cloud = { days: [], files: new Map() };
});

const backup = (scope = "all", insights) => ({
  format: "life-ledger-backup", schemaVersion: 5, scope, data: insights ? { insights } : {},
  range: scope === "all" ? { scope, start: null, end: null } : { scope, start: "2026-08-01", end: "2026-08-31" },
});
const insightsOf = (items, deleted = {}) => ({ weeks: { "2026-W33": { items } }, deleted, marks: {} });
const run = (controller = new AbortController(), said = []) => ({ controller, said, signal: controller.signal, say: text => said.push(text) });
const download = (blob, name) => downloads.push({ blob, name });
const exportAll = (data = backup(), how = run(), bridge = null) => exportMediaBackup(data, how, { bridge, download });

async function opened(blob = downloads[0].blob) {
  const { manifest, entries } = await LifeLedgerMediaBackup.parseBundle(blob);
  const rows = [];
  for (const { photo, blob } of entries) rows.push({ ...photo, bytes: new Uint8Array(await blob.arrayBuffer()) });
  return { manifest, rows };
}
const temporary = () => [...files.keys()];
const toasted = () => { toast.notify(); return toast.getSnapshot().message; };

// One of every kind on this device; the wall also has a sample photo, which is never exported.
async function fill() {
  await pageState.photoMemories.restorePhoto({ date: "2026-08-12", backupId: "local-abc-1", width: 8, height: 6, createdAt: 101 }, blobOf(1));
  await pageState.photoMemories.restorePhoto({ date: "2026-07-01", backupId: "local-abc-2", width: 8, height: 6, createdAt: 102 }, blobOf(2));
  await wallStores.wall.add({ id: uuid(11), name: "a very long file name ".repeat(6), type: "image/jpeg", blob: blobOf(11), created: 211, x: 0, y: 100 });
  await wallStores.wall.store.put({ id: "demo-sunset", name: "sample", type: "image/jpeg", blob: blobOf(3), created: 1 });
  await wallStores.wall3.store.put({ id: uuid(13), name: "no focus.mp4", type: "video/mp4", blob: blobOf(13, "video/mp4"), created: 213 });
  await addImage(uuid(21), blobOf(21, "image/png"));
  await splashMedia.put({ id: "img-1", kind: "image", name: "Scene.png", contentType: "image/png", bytes: bytes(31).buffer, width: 2, height: 3, createdAt: 7 });
}
const INSIGHTS = insightsOf([{ id: "i1", images: [{ id: uuid(21), thumb: uuid(21) }] }]);
// [date or mark, wall, id, name, type, time, x, y, bytes], written out by hand from fill().
const EXPECTED = [
  ["2026-07-01", undefined, "local-abc-2", undefined, "image/jpeg", 102, undefined, undefined, bytes(2)],
  ["2026-08-12", undefined, "local-abc-1", undefined, "image/jpeg", 101, undefined, undefined, bytes(1)],
  ["__wall__", "wall", uuid(11), "a very long file name ".repeat(6), "image/jpeg", 211, 0, 100, bytes(11)],
  ["__wall__", "wall3", uuid(13), "no focus.mp4", "video/mp4", 213, 50, 50, bytes(13)],
  ["__insight__", undefined, uuid(21), undefined, "image/png", 0, undefined, undefined, bytes(21)],
  ["__splash_image__", undefined, "img-1", "Scene.png", "image/png", 7, undefined, undefined, bytes(31)],
];
const listed = rows => rows.map(row => [row.date, row.wall, row.date.startsWith("_") ? row.id : row.backupId, row.name, row.contentType, row.createdAt, row.x, row.y, row.bytes]);

test("everything on this device goes into one file, each file read once", async t => {
  await fill();
  const days = t.mock.method(pageState.photoMemories, "readPhotoData");
  const walls = Object.values(wallStores).map(wall => t.mock.method(wall, "read"));
  const how = run();
  await exportAll(backup("all", INSIGHTS), how);
  const { manifest, rows } = await opened();
  assert.deepEqual(listed(rows), EXPECTED);
  assert.equal(manifest.version, 2);
  assert.equal(manifest.missing, undefined);
  assert.match(downloads[0].name, /^life-ledger-complete-\d{4}-\d{2}-\d{2}\.llmedia$/);
  assert.equal(days.mock.callCount(), 2);
  assert.equal(walls.reduce((sum, read) => sum + read.mock.callCount(), 0), 2);
  assert.deepEqual([how.said.length, how.said[0], how.said.at(-1)], [6, "backup.exportProgress:1:6", "backup.exportProgress:6:6"]);
  assert.deepEqual([asked, toasted()], [[], "toast.exported"]);
});

test("what the browser reads back from disk is not copied; the rest goes through one temporary file", async () => {
  await fill();
  const written = [];
  faults.write = data => { written.push(data.constructor.name); };
  await exportAll(backup("all", INSIGHTS));
  // As stored, with no Blob beside them: two day photos and the quote's picture.
  assert.deepEqual(written, ["ArrayBuffer", "ArrayBuffer", "ArrayBuffer"]);
  assert.equal(temporary().length, 1, "kept while the download may still be reading");
  assert.equal(files.get(temporary()[0]).size, 120);
  await clearExports();
  assert.deepEqual([temporary(), [...locks]], [[], []]);
});

test("a month takes its day photos alone, and stays a version 1 file", async () => {
  await fill();
  await exportAll(backup("month", INSIGHTS));
  const { manifest, rows } = await opened();
  assert.deepEqual([manifest.version, rows.map(row => row.backupId)], [1, ["local-abc-1"]]);
  assert.match(downloads[0].name, /^life-ledger-media-2026-08-\d{4}-\d{2}-\d{2}\.llmedia$/);
});

// What "Clear this device" leaves: pictures in the store, no record that names them.
test("this device's insight pictures all go, also those no record names", async () => {
  await addImage(uuid(21), blobOf(21, "image/png"));
  await addImage(uuid(24), blobOf(24, "image/png"));
  assert.equal((await countMedia({})).insight, 2);
  await exportAll();
  const file = downloads[0].blob;
  const { manifest, rows } = await opened();
  assert.deepEqual([rows.map(row => [row.id, row.bytes]), manifest.missing], [[[uuid(21), bytes(21)], [uuid(24), bytes(24)]], undefined]);
  assert.deepEqual([toasted(), asked], ["toast.exported", []]);
  // The restore takes them, records or not.
  disk.clear();
  const done = await restoreMedia(await LifeLedgerMediaBackup.parseBundle(file));
  assert.deepEqual([done.stored, (await countMedia({})).insight], [2, 2]);
});

// Referred to but not there: a row without a file of each kind, and screenshots nobody stored.
async function holes() {
  disk.rows("life-ledger-photos", "photos").set("p", { id: "p", backupId: "local-abc-9", date: "2026-08-01", type: "image/jpeg", createdAt: 1 });
  await wallStores.wall.store.put({ id: uuid(12), name: "lost", type: "image/jpeg", created: 1 });
  await splashMedia.put({ id: "img-2", kind: "image", contentType: "image/png", createdAt: 1 });
  return insightsOf([
    { id: "i1", images: [{ id: uuid(22) }] },
    { id: "i2", images: [{ id: uuid(22) }] }, // named twice, counted once
    { id: "old", images: [{ id: uuid(23) }] }, // deleted long ago: this device may have removed it itself
  ], { old: 1 });
}

test("what is really not there is asked about once, and counted by kind", async () => {
  const insights = await holes();
  await exportAll(backup("all", insights));
  assert.deepEqual(asked, ["backup.exportMissing:4"]);
  assert.deepEqual((await opened()).manifest.missing, { day: 1, wall: 1, insight: 1, splash: 1 });
  assert.equal(toasted(), "backup.exportedWithout:4");
});

test("no to that question: no file, no temporary file, no word", async () => {
  await fill();
  answers = [false];
  const before = toasted();
  await exportAll(backup("all", await holes()));
  assert.deepEqual([downloads, temporary(), toasted()], [[], [], before]);
});

test("a screenshot of a long deleted insight goes along while it is there", async () => {
  await addImage(uuid(23), blobOf(23, "image/png"));
  await exportAll(backup("all", insightsOf([{ id: "old", images: [{ id: uuid(23) }] }], { old: 1 })));
  assert.deepEqual((await opened()).rows.map(row => row.id), [uuid(23)]);
});

test("a store that cannot be read makes no file", async () => {
  await fill();
  disk.broken = new DOMException("gone", "UnknownError");
  await assert.rejects(exportAll(), { name: "UnknownError" });
  assert.deepEqual([downloads, temporary()], [[], []]);
});

// The picture and music chosen in the settings travel in a .json; their files do not.
const SPLASH_KEY = "life-ledger-android-splash-v1";
const device = (values = {}) => {
  const map = new Map(Object.entries(values));
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
};
const chosenOn = (storage, ids) => {
  const chosen = device({ [SPLASH_KEY]: JSON.stringify({ frequency: "daily", activeImageId: ids[0], activeAudioId: ids[1] }) });
  const json = JSON.parse(JSON.stringify(coreBackup.createBackup("all", { state: { habits: [], logs: {} }, storage: chosen })));
  applyBackupPreferences(storage, coreBackup.importedPayload(json).preferences);
  return coreBackup.createBackup("all", { state: { habits: [], logs: {} }, storage });
};

test("chosen quote media count as referred to: restored from a .json onto an empty device they are missing", async () => {
  await exportAll(chosenOn(device(), ["img-1", "aud-1"]));
  assert.deepEqual(asked, ["backup.exportMissing:2"]);
  assert.deepEqual((await opened()).manifest.missing, { splash: 2 });
  // One of them is here, and one id chosen twice is counted once.
  await splashMedia.put({ id: "img-1", kind: "image", contentType: "image/png", bytes: bytes(31).buffer, createdAt: 7 });
  for (const [ids, missing, kept] of [[["img-1", "aud-1"], { splash: 1 }, ["img-1"]], [["aud-9", "aud-9"], { splash: 1 }, ["img-1"]], [["img-1", ""], undefined, ["img-1"]]]) {
    downloads = [];
    await exportAll(chosenOn(device(), ids));
    const { manifest, rows } = await opened();
    assert.deepEqual([manifest.missing, rows.map(row => row.id)], [missing, kept], ids.join());
  }
});

test("hosted: a chosen quote file that is not here is no file of unknown size", async () => {
  hosted();
  records = { wallMedia: { wall: [], wall2: [], wall3: [] } };
  faults.noStorage = true;
  await exportAll(chosenOn(device(), ["img-1", ""]));
  assert.deepEqual(asked, ["backup.exportMissing:1"], "no question about memory");
});

// ---- Hosted edition.
const cloudDay = (n, more) => ({ id: uuid(100 + n), backupId: `local-abc-${n}`, date: "2026-08-12", contentType: "image/jpeg", size: 40, width: 8, height: 6, createdAt: 100 + n, url: "x", ...more });
function hosted() {
  edition(true);
  cloud.days = [cloudDay(1)];
  cloud.files.set(uuid(101), blobOf(1));
  cloud.files.set(uuid(11), blobOf(11));
  cloud.files.set(uuid(21), blobOf(21, "image/png"));
  records = { wallMedia: { wall: [{ id: uuid(11), name: "w.jpg", type: "image/jpeg", created: 1, x: 1, y: 2 }], wall2: [], wall3: [] } };
  return insightsOf([{ id: "i1", images: [{ id: uuid(21) }] }]);
}

test("hosted: every file is downloaded once, through the temporary file", async () => {
  await exportAll(backup("all", hosted()));
  assert.deepEqual((await opened()).rows.map(row => row.bytes), [bytes(1), bytes(11), bytes(21)]);
  assert.equal(requests.filter(url => !url.includes("?")).length, 3);
  assert.equal(files.get(temporary()[0]).size, 120);
});

test("hosted: a 404 is missing, whatever kind it is", async () => {
  const insights = hosted();
  cloud.files.clear();
  await exportAll(backup("all", insights));
  assert.deepEqual((await opened()).manifest.missing, { day: 1, wall: 1, insight: 1 });
});

test("hosted: anything else stops the export, says why and leaves nothing", async () => {
  const insights = hosted();
  const page = () => new Response("<html>sign in</html>", { headers: { "content-type": "text/html" } });
  for (const [where, answer, said] of [
    [uuid(11), () => new TypeError("offline"), "exportOffline"],
    [uuid(101), () => Response.json({ error: "no" }, { status: 401 }), "exportSignedOut"],
    [uuid(21), () => Response.json({ error: "down" }, { status: 503 }), "exportStopped"],
    [uuid(101), () => Response.json({ code: "PHOTO_MONTHLY_LIMIT" }, { status: 429 }), "exportCloudFull"],
    [uuid(11), page, "exportStopped"],
    ["/api/photos?", page, "exportSignedOut"],
    ["/api/photos?", () => Response.json({ photos: [], more: true }), "exportStopped"], // a list that never ends
  ]) {
    refuse = url => url.includes(where) && answer();
    const error = await exportAll(backup("all", insights)).then(() => assert.fail(`${said}: a file was made`), error => error);
    assert.equal(exportErrorText(error), `backup.${said}`);
    assert.deepEqual([downloads, temporary()], [[], []], said);
  }
  refuse = null;
  globalThis.LifeLedgerCloudPulled = false;
  const error = await exportAll(backup("all", insights)).catch(error => error);
  assert.equal(exportErrorText(error), "backup.exportWallFirst", "a wall that was never pulled is not an empty wall");
});

// ---- Where the bytes go when there is no temporary file.
const NO_TEMP = {
  "no private file system": () => { faults.noStorage = true; },
  "no locks": () => { faults.noLocks = true; },
  "no createWritable": () => { faults.noWritable = true; },
  "not enough room": () => { faults.quota = 10; },
};
for (const [name, arrange] of Object.entries(NO_TEMP)) test(`built in memory: ${name}; a small one is not asked about`, async () => {
  await fill();
  arrange();
  await exportAll(backup("all", INSIGHTS));
  assert.deepEqual(listed((await opened()).rows), EXPECTED);
  assert.deepEqual([asked, temporary()], [[], []]);
});

// WebKit after a file in the private file system: far more used than the quota, and no usageDetails.
test("a usage without usageDetails is not believed: only more than the quota has no room", async () => {
  for (const [estimate, bytes, room] of [
    [{ quota: 1000, usage: 31000 }, 120, true],
    [{ quota: 1000, usage: 31000, usageDetails: {} }, 120, false],
    [{ quota: 1000, usage: 900, usageDetails: {} }, 120, false],
    [{ quota: 100, usage: 0 }, 120, false],
    [{ quota: 100, usage: 0, usageDetails: {} }, 120, false],
    [{ quota: 1000, usage: 880, usageDetails: {} }, 120, true],
  ]) {
    faults.estimate = estimate;
    const temp = await openTemp(bytes);
    assert.equal(Boolean(temp), room, JSON.stringify(estimate));
    await temp?.drop();
  }
});

test("a full store while writing: the file goes, and it starts over in memory", async () => {
  await fill();
  let writes = 0;
  faults.write = () => { if (++writes === 2) throw new DOMException("full", "QuotaExceededError"); };
  await exportAll(backup("all", INSIGHTS));
  assert.deepEqual(listed((await opened()).rows), EXPECTED);
  assert.deepEqual([temporary(), [...locks]], [[], []]);
});

test("another failure while writing makes no file and leaves none", async () => {
  await fill();
  faults.write = () => { throw new DOMException("broken", "InvalidStateError"); };
  await assert.rejects(exportAll(), { name: "InvalidStateError" });
  assert.deepEqual([downloads, temporary(), [...locks]], [[], [], []]);
});

// Day photos that say they are `size` bytes each.
const sized = size => {
  pageState.photoMemories = {
    listEntries: async () => [{ id: "p1", backupId: "p1", date: "2026-08-12", contentType: "image/jpeg", size }],
    readPhoto: async () => blobOf(1),
  };
};

test("without a temporary file, over 300 MiB in memory is asked about before anything is read", async () => {
  faults.noStorage = true;
  sized(MEMORY_WARN_BYTES);
  await exportAll();
  assert.deepEqual(asked, [], "exactly the limit is not over it");
  sized(MEMORY_WARN_BYTES + 1);
  answers = [false];
  const how = run();
  downloads = [];
  await exportAll(backup(), how);
  assert.deepEqual([asked, how.said, downloads], [["backup.exportMemory"], [], []]);
  await exportAll();
  assert.equal(downloads.length, 1, "a yes goes on");
  asked = [];
  await exportAll(backup("month"));
  assert.deepEqual(asked, [], "a month has no smaller way to offer");
});

test("without a temporary file, cloud files of unknown size are asked about too", async () => {
  const insights = hosted();
  faults.noStorage = true;
  answers = [false];
  await exportAll(backup("all", insights));
  assert.deepEqual([asked, downloads, requests.filter(url => !url.includes("?"))], [["backup.exportMemory"], [], []]);
});

// ---- Cancel.
const never = () => new Promise(() => {});
const until = async check => { while (!check()) await new Promise(done => setTimeout(done, 1)); };
async function cancelled(data, how = run(), stuck) {
  const exporting = exportAll(data, how);
  await until(stuck);
  how.controller.abort();
  await assert.rejects(exporting, { name: "AbortError" });
  assert.deepEqual([downloads, temporary(), [...locks]], [[], [], []]);
}

test("cancel while listing, reading or writing: nothing is left", async t => {
  await fill();
  const list = t.mock.method(pageState.photoMemories, "listEntries", never);
  await cancelled(backup(), run(), () => list.mock.callCount());
  list.mock.restore();
  const wall = t.mock.method(wallStores.wall, "read", never);
  await cancelled(backup(), run(), () => wall.mock.callCount());
  wall.mock.restore();
  const how = run();
  let writes = 0;
  faults.write = () => { if (++writes === 2) how.controller.abort(); };
  await assert.rejects(exportAll(backup(), how), { name: "AbortError" });
  assert.deepEqual([downloads, temporary()], [[], []]);
});

test("cancel while a question is open: nothing is left", async () => {
  await fill();
  const insights = await holes();
  window.appConfirm = async question => { asked.push(question); return never(); };
  try {
    await cancelled(backup("all", insights), run(), () => asked.length);
    asked = [];
    faults.noStorage = true;
    sized(MEMORY_WARN_BYTES + 1);
    await cancelled(backup(), run(), () => asked.length);
  } finally {
    window.appConfirm = async question => { asked.push(question); return answers.length ? answers.shift() : true; };
  }
});

// ---- The native pickers.
function nativeBridge(mac, more) {
  const calls = [], written = [];
  const bridge = {
    rawBytes: true, pickExport: async () => { calls.push("pick"); return { uri: "x" }; }, openWrite: async () => ({ handle: 1 }),
    writeChunk: async (_, data) => { calls.push("write"); written.push(data.slice()); }, closeWrite: async (_, crc) => { calls.push("close"); return { checksum: String(crc >>> 0) }; },
    ...(mac ? { abortWrite: async () => { calls.push("abort"); } } : {}), ...more,
  };
  return { bridge, calls, blob: () => new Blob(written) };
}

test("native: missing ones are known before the picker, and one file is read at a time", async () => {
  await fill();
  const insights = await holes();
  insights.weeks["2026-W33"].items.push({ id: "i3", images: [{ id: uuid(21) }] });
  answers = [false];
  const no = nativeBridge(true);
  await exportAll(backup("all", insights), run(), no.bridge);
  assert.deepEqual([asked, no.calls], [["backup.exportMissing:4"], []]);
  const yes = nativeBridge(true);
  await exportAll(backup("all", insights), run(), yes.bridge);
  const { manifest, rows } = await opened(yes.blob());
  assert.deepEqual(listed(rows), EXPECTED);
  assert.deepEqual(manifest.missing, { day: 1, wall: 1, insight: 1, splash: 1 });
  assert.equal(temporary().length, 0);
});

test("native: a file that changed in between stops; the Mac takes its file back, Android cannot", async () => {
  await fill();
  for (const mac of [true, false]) {
    const how = run(), native = nativeBridge(mac);
    pageState.photoMemories = { listEntries: async () => [{ id: "p1", backupId: "p1", date: "2026-08-12", contentType: "image/jpeg", size: 39 }], readPhoto: async () => blobOf(1) };
    await assert.rejects(exportAll(backup(), how, native.bridge), /Invalid media record/);
    assert.equal(native.calls.includes("abort"), mac);
    assert.equal(native.calls.includes("close"), !mac);
    assert.equal(how.incomplete, !mac);
  }
});

test("native: cancel while writing", async () => {
  await fill();
  for (const mac of [true, false]) {
    const how = run(), native = nativeBridge(mac, { writeChunk: async () => { how.controller.abort(); } });
    await assert.rejects(exportAll(backup(), how, native.bridge), { name: "AbortError" });
    assert.equal(native.calls.includes("abort"), mac);
    assert.equal(how.incomplete, !mac);
  }
});

// ---- The temporary file's life.
async function downloaded(open = openTemp) {
  const temp = await open(0);
  await temp.add(blobOf(1));
  await temp.close();
  temp.keep();
  return temporary().at(-1);
}

test("five minutes after the download started the file goes", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await downloaded();
  t.mock.timers.tick(5 * 60 * 1000 - 1);
  assert.equal(temporary().length, 1);
  t.mock.timers.tick(1);
  t.mock.timers.reset();
  await until(() => !temporary().length && !locks.size);
});

test("two windows: a cleaner leaves the other window's file until that window is gone", async () => {
  const [one, two] = await Promise.all(["one", "two"].map(name => import(`../ui/export-temp.js?${name}`)));
  const first = await downloaded(one.openTemp), second = await downloaded(two.openTemp);
  await two.clearExports();
  assert.deepEqual(temporary(), [first]);
  assert.notEqual(first, second);
  await downloaded(two.openTemp);
  await two.clearExports();
  assert.deepEqual(temporary(), [first]);
  locks.delete(first); // a closed window frees its lock by itself
  await two.clearExports();
  assert.deepEqual(temporary(), []);
  await one.clearExports(); // its file is gone already
});

test("a browser that cannot open its private file system has nothing to clean, and exports from memory", async t => {
  const refused = () => { throw new DOMException("refused", "UnknownError"); };
  const open = t.mock.method(fileSystem, "getDirectory", async () => refused());
  await clearExports();
  await fill();
  await exportAll(backup("all", INSIGHTS));
  assert.deepEqual(listed((await opened()).rows), EXPECTED);
  open.mock.restore();
  t.mock.method(fileSystem, "getDirectory", async () => ({ getDirectoryHandle: async () => refused() }));
  await assert.rejects(clearExports(), { name: "UnknownError" }, "any other failure is not passed over");
});

test("a file left by a closed window goes, and a failed removal is not passed over", async t => {
  await folder.getFileHandle("export-left");
  made = true;
  const remove = t.mock.method(folder, "removeEntry", async () => { throw new DOMException("busy", "NoModificationAllowedError"); });
  await assert.rejects(clearExports(), { name: "NoModificationAllowedError" });
  remove.mock.restore();
  await clearExports();
  assert.deepEqual(temporary(), []);
});

test("\"Clear this device\" deletes the temporary file, also when it is finished at the next start", async () => {
  await downloaded();
  await folder.getFileHandle("export-left");
  const marks = new Map([["life-ledger-clearing", "2"]]);
  globalThis.LifeLedgerCore.store = { stateStorage: { getItem: key => marks.get(key) ?? null, removeItem: key => marks.delete(key), flush: async () => null } };
  await finishClear();
  assert.deepEqual([temporary(), marks.size], [[], 0]);
});

test("the sign-out, the start of the app and the next export clean up too", async () => {
  const { readFileSync } = await import("node:fs");
  for (const file of ["ui/shell/CloudbaseAuth.jsx", "ui/start.js", "ui/backup.js"]) {
    assert.match(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /(clear|sweep)Exports\(\)/, file);
  }
});

// ---- The texts.
test("each scope says what its file does not hold, in three languages", () => {
  const scoped = ["month", "week", "day"];
  assert.deepEqual(leftOutKeys("all", false, true), ["leftOutAll", "leftOutHeld", "leftOutHint"]);
  assert.deepEqual(leftOutKeys("all", true, true), ["exportTakes", "leftOutComplete"]);
  assert.deepEqual(leftOutKeys("month", true, true), ["leftOutMonth", "leftOutScope"]);
  for (const scope of scoped) assert.deepEqual(leftOutKeys(scope, false, true), ["leftOutPart", "leftOutScope"]);
  assert.deepEqual(leftOutKeys("all", false, false), ["leftOutNever"]);
  assert.deepEqual(leftOutKeys("day", false, false), ["leftOutNever", "leftOutScope"]);
  const keys = ["leftOutAll", "leftOutHeld", "leftOutHint", "leftOutComplete", "leftOutMonth", "leftOutPart", "leftOutScope", "leftOutNever",
    "siteFull", "deviceFull", "diskFull", "exportCancel", "exportProgress", "exportMissing", "exportedWithout", "exportMemory", "exportStopped",
    "exportSignedOut", "exportOffline", "exportCloudFull", "exportWallFirst", "exportIncomplete", "mediaHelp", "mediaOnlyMonth"];
  for (const lang of ["zh", "en", "de"]) for (const key of keys) assert.notEqual(translate(lang, `backup.${key}`), `backup.${key}`, `${lang} ${key}`);
});

test("the counts of the note: only those that answer", async () => {
  await fill();
  assert.deepEqual(await countMedia({ insights: INSIGHTS }), { day: 2, wall: 2, insight: 1, splash: 1 });
  pageState.photoMemories = { countPhotos: async () => { throw new Error("offline"); } };
  assert.equal((await countMedia({})).day, undefined);
});

test("a month lists only its range, and nothing else", async () => {
  await fill();
  const entries = await collectMedia(backup("month"));
  assert.deepEqual(entries.map(entry => entry.kind), ["day"]);
});
