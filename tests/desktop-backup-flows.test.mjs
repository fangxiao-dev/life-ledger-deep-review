// The Mac and Android backup flows of ui/backup.js and ui/restore-records.js, run as they are against the real Mac
// bridge script. Only the page around them and the native commands are stood in for.
import test from "node:test";
import assert from "node:assert/strict";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import * as core from "../core/backup.js";
import { privateFiles } from "./helpers/private-files.mjs";

const KIB = 1024, MIB = 1024 * 1024;
const root = fileURLToPath(new URL("../", import.meta.url));
const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// The flows with every other module of the page replaced by `__stubs`.
const flows = (await build({
  absWorkingDir: root, bundle: true, format: "iife", globalName: "flows", write: false,
  stdin: { resolveDir: root, contents: `export * as backup from "./ui/backup.js"; export * as restore from "./ui/restore-records.js"; export * as bridge from "./ui/data-bridge.js"; export * as settings from "./ui/profile-settings.js";` },
  plugins: [{
    name: "stubs",
    setup(b) {
      b.onResolve({ filter: /^\.\.?\// }, args => args.importer.includes("ui") && !/\/(backup|restore-records|media-restore|media-export|export-temp|data-bridge|profile-settings)\.js$/.test(args.path) ? { path: "stubs", namespace: "stubs" } : undefined);
      b.onLoad({ filter: /./, namespace: "stubs" }, () => ({ contents: "module.exports = __stubs;" }));
    },
  }],
})).outputFiles[0].text;

// The native commands of backup_io.rs, as far as the page can see them.
function fakeNative(dir, { failWrite, pick, asArray } = {}) {
  const calls = [], sizes = { written: [], read: [] }, handles = new Map();
  let last = 0;
  const target = join(dir, "backup.llmedia");
  const invoke = async (command, args, options) => {
    calls.push(command);
    if (command === "backup_pick_export") {
      const temporary = join(dir, "export.tmp");
      handles.set(++last, { temporary, fd: openSync(temporary, "w"), crc: 0 });
      return { cancelled: false, uri: last };
    }
    if (command === "backup_write_chunk") {
      if (failWrite) throw failWrite; // the Mac bridge rejects with a plain string
      const file = handles.get(Number(options.headers["X-Life-Ledger-Handle"]));
      assert.ok(args instanceof Uint8Array, "raw bytes, not base64");
      sizes.written.push(args.byteLength);
      writeSync(file.fd, args);
      file.crc = crc32(args, file.crc);
      return null;
    }
    if (command === "backup_close_write") {
      const file = handles.get(args.handle);
      assert.equal(args.crc, file.crc >>> 0);
      closeSync(file.fd);
      renameSync(file.temporary, target);
      return { checksum: String(file.crc >>> 0) };
    }
    if (command === "backup_abort_write") {
      const file = handles.get(args.handle);
      closeSync(file.fd);
      rmSync(file.temporary);
      return null;
    }
    if (command === "backup_pick_import") {
      const path = pick || target;
      handles.set(++last, { fd: openSync(path, "r"), name: path.split(/[\\/]/).pop() });
      return { cancelled: false, uri: last, displayName: handles.get(last).name, length: statSync(path).size };
    }
    if (command === "backup_open_read") {
      Object.assign(handles.get(args.uri), { position: 0, crc: 0 });
      return { handle: args.uri };
    }
    if (command === "backup_read_chunk") {
      const file = handles.get(args.handle), chunk = Buffer.alloc(Math.min(args.maxBytes, MIB));
      const length = readSync(file.fd, chunk, 0, chunk.length, file.position);
      file.position += length;
      const bytes = new Uint8Array(chunk.subarray(0, length));
      file.crc = crc32(bytes, file.crc);
      sizes.read.push(length);
      return asArray ? [...bytes] : bytes.buffer;
    }
    if (command === "backup_close_read") return { checksum: String(handles.get(args.handle).crc >>> 0) };
    throw new Error(`unexpected ${command}`);
  };
  const close = () => { for (const file of handles.values()) try { closeSync(file.fd); } catch { /* already closed */ } };
  return { invoke, calls, sizes, target, close };
}

function macBridge(invoke) {
  const window = { __TAURI__: { core: { invoke } } };
  new Function("window", source("desktop/mac/backup-bridge.js"))(window);
  return window.LifeLedgerDesktopBridge;
}

function mediaBackup() {
  const window = {};
  new Function("window", source("core/media-backup.js"))(window);
  return window.LifeLedgerMediaBackup;
}

const photoBytes = size => { const bytes = new Uint8Array(size); for (let i = 0; i < size; i++) bytes[i] = i % 251; return bytes; };
const photoResponse = bytes => async () => ({ ok: true, headers: { get: () => "image/jpeg" }, blob: async () => new Blob([bytes], { type: "image/jpeg" }) });
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const photos = count => Array.from({ length: count }, (_, i) => ({ id: `p${i}`, date: "2026-03-01", url: `blob:${i}` }));
const backupFile = () => ({
  format: "life-ledger-backup", schemaVersion: 3, scope: "month", range: { start: "2026-03-01", end: "2026-03-31" },
  data: { habits: [], logs: {}, exportMeta: { scope: "month" } },
});

// One page: the flows, a Mac (or Android) bridge, and what the user would see.
// bytes: this device has three day photos of these bytes, for an export.
function page({ mac, android, restorePhoto, listEntries, wallAdd, dialog, bytes, saveBackupJson } = {}) {
  const seen = { alerts: [], toasts: [], notices: [], questions: [], written: null, wallRows: null };
  if (mac && saveBackupJson) mac.saveBackupJson = saveBackupJson;
  const pageState = {
    desktopBridge: mac || null, desktopNativeBackup: Boolean(mac), androidNativeBackup: Boolean(android),
    photosEnabled: true, currentLang: "en", i18n: { en: { locale: "en" } }, MAX_IMPORT_BYTES: 50 * MIB,
    stateStorage: { getItem: () => null }, RESTORE_SAFETY_KEY: "safety", STORAGE_KEY: "records",
    photoMemories: {
      listEntries: listEntries || (async () => (bytes ? photos(3).map(({ url, ...photo }) => ({ ...photo, contentType: "image/jpeg", size: bytes.length })) : [])),
      readPhoto: async () => new Blob([bytes], { type: "image/jpeg" }), readPhotoData: async () => bytes.slice().buffer, restorePhoto: restorePhoto || (async () => {}),
    },
  };
  const window = {
    LifeLedgerViews: { render() {} }, LifeLedgerMediaBackup: mediaBackup(), LifeLedgerAndroidBackup: android,
    LifeLedgerCore: { backup: { ...core, createBackup: () => backupFile() }, restore: { restoredRecords: ({ wallRows }) => { seen.wallRows = wallRows; return { settings: {}, undoCopy: {}, records: {} }; } } },
    appAlert: async message => seen.alerts.push(message), appConfirm: async question => { seen.questions.push(question); return true; },
  };
  const stubs = {
    pageState, tr: key => key, languageText: zh => zh, $: () => dialog || null, $$: () => [], readData: () => ({}),
    showToast: message => seen.toasts.push(message), isoDate: () => "2026-04-01",
    // The wall and insight stores; the hosted edition's walls are tried in media-restore.test.mjs.
    wallStores: { wall: { cloudOn: () => false, add: wallAdd || (async () => "added") } }, MAX_PER_DAY: 3,
    onClear: () => {}, cannotFit: async () => false,
    checkSampleUnchanged: async () => true, sampleRecordsUnchanged: () => true, isDemoWorkspaceActive: () => false, cleanStarterWorkspaceBase: () => ({}),
    orSayWhy: work => work.catch(error => seen.notices.push(error.notice)),
    replaceAndReload: async ({ prepare, build: records }) => { seen.written = records(await prepare()); },
  };
  globalThis.LifeLedgerCore = window.LifeLedgerCore;
  const loaded = new Function("window", "__stubs", "localStorage", `${flows}\nreturn flows;`)(window, stubs, {});
  loaded.backup.init();
  return { ...loaded, pageState, seen };
}

async function withDir(work) {
  const dir = mkdtempSync(join(tmpdir(), "ll-flows-"));
  try { await work(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const quiet = t => t.mock.method(console, "warn", () => {});

test("over 160 MiB goes through the Mac bridge in small pieces and comes back unchanged", () => withDir(async dir => {
  const native = fakeNative(dir), bridge = macBridge(native.invoke).chunks, media = mediaBackup();
  const bytes = photoBytes(1_200_000), backup = { ...backupFile(), padding: "x".repeat(2 * MIB) }; // a manifest over one read
  const picked = await bridge.pickExport("a.llmedia");
  const sink = await core.androidWriteSink(bridge, picked.uri, media.STREAM_CHUNK_BYTES);
  await media.writeBundle(sink, backup, photos(150), photoResponse(bytes));
  await sink.close();
  assert.ok(statSync(native.target).size > 160 * MIB);
  const opened = await bridge.pickImport();
  const reader = await core.androidReadSource(bridge, opened.uri);
  const { manifest, entries } = await media.parseBundleStream(reader, reader.length);
  assert.equal(manifest.backup.padding.length, 2 * MIB);
  assert.equal(entries.length, 150);
  const expected = sha(bytes);
  for (const entry of entries) assert.equal(sha(new Uint8Array(await (await entry.readBlob()).arrayBuffer())), expected);
  await reader.close();
  native.close();
  assert.ok(Math.max(...native.sizes.written) <= 64 * KIB, "one write call never carries more than 64 KiB");
  assert.ok(Math.max(...native.sizes.read) <= MIB, "one read call never returns more than 1 MiB");
}));

test("one read returns one native chunk, and the postMessage fallback's array is bytes too", () => withDir(async dir => {
  writeFileSync(join(dir, "backup.llmedia"), photoBytes(3 * MIB));
  const native = fakeNative(dir, { asArray: true }), bridge = macBridge(native.invoke).chunks;
  const reader = await core.androidReadSource(bridge, (await bridge.pickImport()).uri);
  const part = await reader.read(3 * MIB);
  assert.ok(part instanceof Uint8Array);
  assert.equal(part.byteLength, MIB);
  assert.deepEqual(native.sizes.read, [MIB]);
  native.close();
}));

test("a Mac export that succeeds commits once and never aborts", t => withDir(async dir => {
  writeFileSync(join(dir, "backup.llmedia"), "old");
  const native = fakeNative(dir), { backup, seen } = page({ mac: macBridge(native.invoke) });
  await backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
  assert.deepEqual(seen.toasts, ["toast.exported"]);
  assert.equal(native.calls.filter(c => c === "backup_close_write").length, 1);
  assert.ok(!native.calls.includes("backup_abort_write"));
  assert.notEqual(readFileSync(native.target, "utf8"), "old");
}));

test("a Mac export that fails aborts, never commits, and says the disk is full", t => withDir(async dir => {
  quiet(t);
  writeFileSync(join(dir, "backup.llmedia"), "old");
  const native = fakeNative(dir, { failWrite: "disk-full" }), { backup, seen } = page({ mac: macBridge(native.invoke), bytes: photoBytes(1000) });
  await backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
  assert.ok(native.calls.includes("backup_abort_write"));
  assert.ok(!native.calls.includes("backup_close_write"), "closing would rename half a file over the old one");
  assert.deepEqual(seen.alerts, ["backup.diskFull"]);
  assert.deepEqual(seen.toasts, []);
  assert.equal(readFileSync(native.target, "utf8"), "old");
  assert.deepEqual(readdirSync(dir), ["backup.llmedia"]);
}));

test("a full disk is named for the Mac JSON export too", async t => {
  quiet(t);
  const saveBackupJson = async () => { throw "disk-full"; };
  const { backup, seen } = page({ mac: macBridge(async () => {}), saveBackupJson });
  await backup.exportBackup({ scope: "all" });
  assert.deepEqual(seen.alerts, ["backup.diskFull"]);
});

test("an Android export that fails still closes the handle, once", async t => {
  quiet(t);
  const calls = [];
  const android = {
    pickExport: async () => ({ uri: "content://x" }), openWrite: async () => ({ handle: 1 }),
    writeChunk: async () => { calls.push("write"); throw "provider failed"; }, closeWrite: async () => { calls.push("close"); return {}; },
  };
  const { backup, seen } = page({ android, bytes: photoBytes(1000) });
  await backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
  assert.deepEqual(calls, ["write", "close"]);
  assert.deepEqual(seen.alerts, ["backup.exportStopped\nbackup.exportIncomplete"]);
});

async function exported(dir) {
  const native = fakeNative(dir);
  await page({ mac: macBridge(native.invoke), bytes: photoBytes(1000) }).backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
  native.close();
  assert.ok(existsSync(native.target));
  return native.target;
}

test("the Mac app previews and restores a media backup from the one file it opened", t => withDir(async dir => {
  await exported(dir);
  const native = fakeNative(dir), restored = [];
  const app = page({ mac: macBridge(native.invoke), restorePhoto: async (photo, blob) => restored.push([photo.id, blob.size]) });
  await app.backup.chooseBackupFile(null);
  assert.equal(app.pageState.backupImportView.badge, "MEDIA");
  await app.restore.restorePendingImport();
  assert.deepEqual(restored, [["p0", 1000], ["p1", 1000], ["p2", 1000]]);
  assert.ok(app.seen.written);
  assert.equal(native.calls.filter(c => c === "backup_pick_import").length, 1);
  native.close();
}));

test("a cut-off .llmedia is reported as a bad photo backup, not tried as JSON", t => withDir(async dir => {
  quiet(t);
  const target = await exported(dir);
  writeFileSync(target, readFileSync(target).subarray(0, -1));
  const native = fakeNative(dir), app = page({ mac: macBridge(native.invoke) });
  await app.backup.chooseBackupFile(null);
  assert.deepEqual(app.pageState.backupImportView, { error: "backup.mediaInvalid" });
  assert.equal(native.calls.filter(c => c === "backup_open_read").length, 1);
  native.close();
}));

test("the Mac picker's plain-string errors are understood", async t => {
  quiet(t);
  for (const [error, shown] of [["file-too-large", "backup.tooLarge"], ["unsupported-file-type", "backup.invalid"]]) {
    const app = page({ mac: macBridge(async () => { throw error; }) });
    await app.backup.chooseBackupFile(null);
    assert.deepEqual(app.pageState.backupImportView, { error: shown });
  }
});

test("an Android document without an extension still opens as JSON", async t => {
  quiet(t);
  const bytes = Buffer.from(JSON.stringify(backupFile()));
  let sent = false;
  const android = {
    pickImport: async () => ({ uri: "content://x", displayName: "12345" }), documentLength: async () => ({ length: bytes.length }),
    openRead: async () => { sent = false; return { handle: 1 }; },
    readChunk: async () => { if (sent) return { done: true, data: "" }; sent = true; return { done: false, data: bytes.toString("base64") }; },
    closeRead: async () => ({}),
  };
  const app = page({ android });
  await app.backup.chooseBackupFile(null);
  assert.equal(app.pageState.backupImportView.badge, "JSON");
});

test("a full photo library on the Mac says the device is full, and no record is written", t => withDir(async dir => {
  quiet(t);
  await exported(dir);
  const native = fakeNative(dir);
  const app = page({ mac: macBridge(native.invoke), restorePhoto: async () => { throw Object.assign(new Error("full"), { code: "PHOTO_LOCAL_FULL" }); } });
  await app.backup.chooseBackupFile(null);
  await app.restore.restorePendingImport();
  assert.deepEqual(app.seen.notices, ["backup.deviceFull"]);
  assert.equal(app.seen.written, null);
  native.close();
}));

test("a file from a newer version is named as that, in the web picker and through the native one", t => withDir(async dir => {
  quiet(t);
  const newer = { ...backupFile(), schemaVersion: 99 }, json = join(dir, "newer.json"), bundle = join(dir, "newer.llmedia");
  writeFileSync(json, JSON.stringify(newer));
  writeFileSync(bundle, new Uint8Array(await (await mediaBackup().createBundle(newer, [])).arrayBuffer()));
  for (const path of [json, bundle]) {
    const web = page();
    await web.backup.previewImportFile(Object.assign(new Blob([readFileSync(path)]), { name: path }));
    const native = fakeNative(dir, { pick: path }), mac = page({ mac: macBridge(native.invoke) });
    await mac.backup.previewAndroidImport();
    native.close();
    for (const { pageState } of [web, mac]) assert.deepEqual(pageState.backupImportView, { error: "backup.newerVersion" }, path);
  }
}));

// A hand-made bundle: the magic, then this manifest and its entries' bytes.
function handMade(manifest, ...content) {
  const json = Buffer.from(JSON.stringify({ format: "life-ledger-media-backup", backup: backupFile(), photos: [], ...manifest })), length = Buffer.alloc(4);
  length.writeUInt32LE(json.length);
  return Buffer.concat([Buffer.from(mediaBackup().MAGIC_TEXT), length, json, ...content]);
}
const androidWith = bytes => {
  let at = 0;
  return {
    pickImport: async () => ({ uri: "content://x", displayName: "12345" }), documentLength: async () => ({ length: bytes.length }),
    openRead: async () => { at = 0; return { handle: 1 }; },
    readChunk: async () => { if (at) return { done: true, data: "" }; at = 1; return { done: false, data: bytes.toString("base64") }; },
    closeRead: async () => ({}),
  };
};

test("a newer bundle is named as that everywhere, and a broken one is never tried as JSON", async t => {
  quiet(t);
  for (const [version, shown] of [[3, "backup.newerVersion"], ["x", "backup.mediaInvalid"]]) {
    const bytes = handMade({ version });
    const web = page();
    await web.backup.previewImportFile(Object.assign(new Blob([bytes]), { name: "a.llmedia" }));
    const android = page({ android: androidWith(bytes) });
    await android.backup.chooseBackupFile(null);
    for (const { pageState } of [web, android]) assert.deepEqual(pageState.backupImportView, { error: shown });
  }
});

const DAY = { id: "p1", date: "2026-03-01", contentType: "image/png", size: 1 };
const WALL_ITEM = { id: "00000000-0000-4000-8000-000000000001", date: "__wall__", wall: "wall", name: "w.png", x: 50, y: 50, contentType: "image/png", size: 1 };
const opened = async (app, bytes, native) => {
  if (native) await app.backup.chooseBackupFile(null);
  else await app.backup.previewImportFile(Object.assign(new Blob([bytes]), { name: "a.llmedia" }));
};

test("a file with wall media is restored, and the records are written once after it", async () => {
  const bytes = handMade({ version: 2, photos: [DAY, WALL_ITEM], missing: { wall: 2 } }, Buffer.alloc(2));
  for (const native of [false, true]) {
    const restored = [], app = page({
      android: native ? androidWith(bytes) : undefined,
      restorePhoto: async photo => restored.push(photo.id), wallAdd: async row => { restored.push(row.id); return "added"; },
    });
    await opened(app, bytes, native);
    assert.deepEqual(app.pageState.backupImportView.contents, ["backup.mediaHolds", "backup.mediaLacks"]);
    await app.restore.restorePendingImport();
    assert.deepEqual(restored, ["p1", WALL_ITEM.id]);
    assert.deepEqual([app.seen.notices, Boolean(app.seen.written)], [[], true]);
  }
});

test("a restore that stops half way writes no record and says what stays", async t => {
  quiet(t);
  const bytes = handMade({ version: 2, photos: [DAY, WALL_ITEM] }, Buffer.alloc(2));
  const app = page({ wallAdd: async () => { throw new Error("no"); } });
  await opened(app, bytes);
  await app.restore.restorePendingImport();
  assert.deepEqual([app.seen.notices, app.seen.written], [["backup.mediaStopped\nbackup.mediaKept"], null]);
});

test("photos that do not fit are said in the question; without knowing that there is no restore", async t => {
  quiet(t);
  const bytes = handMade({ version: 2, photos: [DAY] }, Buffer.alloc(1));
  const full = page({ listEntries: async () => [1, 2, 3].map(n => ({ date: DAY.date, backupId: `here-${n}` })) });
  await opened(full, bytes);
  await full.restore.restorePendingImport();
  assert.match(full.seen.questions[0], /\n\nbackup\.mediaNoRoom$/);
  const blind = page({ listEntries: async () => { throw new Error("offline"); } });
  await opened(blind, bytes);
  await blind.restore.restorePendingImport();
  assert.deepEqual([blind.seen.alerts, blind.seen.questions, blind.seen.written], [["backup.mediaNoCheck"], [], null]);
  const offline = page({ listEntries: async () => { throw new TypeError("Failed to fetch"); } });
  offline.pageState.cloudMode = true;
  await opened(offline, bytes);
  await offline.restore.restorePendingImport();
  assert.deepEqual([offline.seen.alerts, offline.seen.written], [["backup.mediaOffline"], null]);
});

test("a file picked or a dialog closed while the check runs ends the restore without a word", async t => {
  quiet(t);
  const bytes = handMade({ version: 2, photos: [DAY] }, Buffer.alloc(1));
  const ways = {
    "another file": app => opened(app, bytes),
    "dialog closed by its button": app => app.backup.clearImportSelection(),
    "dialog closed by Escape": (app, dialog) => { dialog.open = false; },
  };
  for (const [way, act] of Object.entries(ways)) for (const fails of [false, true]) {
    const dialog = { open: true };
    let answer;
    const app = page({ dialog, listEntries: () => new Promise((resolve, reject) => { answer = fails ? () => reject(new Error("no")) : () => resolve([]); }) });
    await opened(app, bytes);
    const restoring = app.restore.restorePendingImport();
    await act(app, dialog);
    answer();
    await restoring;
    assert.deepEqual([app.seen.questions, app.seen.alerts, app.seen.written], [[], [], null], `${way}, check ${fails ? "failed" : "answered"}`);
  }
});

test("picking a file in the Mac app reads its manifest, not its photos", t => withDir(async dir => {
  const made = fakeNative(dir);
  await page({ mac: macBridge(made.invoke), bytes: photoBytes(1_000_000) }).backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
  made.close();
  const native = fakeNative(dir), app = page({ mac: macBridge(native.invoke) });
  await app.backup.chooseBackupFile(null);
  assert.equal(app.pageState.backupImportView.badge, "MEDIA");
  assert.ok(native.sizes.read.reduce((sum, n) => sum + n, 0) < 10_000, "no photo was read");
  native.close();
}));

test("a cancelled export says nothing; only Android, which cannot take the file back, names it incomplete", async () => {
  const calls = [];
  let app;
  const native = async (dir) => {
    const made = fakeNative(dir);
    app = page({ mac: macBridge((command, ...rest) => { if (command === "backup_write_chunk") app.backup.cancelExport(); return made.invoke(command, ...rest); }), bytes: photoBytes(1000) });
    await app.backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
    assert.ok(made.calls.includes("backup_abort_write"));
    assert.deepEqual([app.seen.alerts, app.seen.toasts, readdirSync(dir)], [[], [], []]);
  };
  await withDir(native);
  const android = {
    pickExport: async () => ({ uri: "content://x" }), openWrite: async () => ({ handle: 1 }),
    writeChunk: async () => { calls.push("write"); app.backup.cancelExport(); }, closeWrite: async () => { calls.push("close"); return {}; },
  };
  app = page({ android, bytes: photoBytes(1000) });
  await app.backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
  assert.deepEqual(calls, ["write", "close"]);
  assert.deepEqual([app.seen.alerts, app.seen.toasts], [["backup.exportIncomplete"], []]);
});

// This device's month export through the browser's download, with a private file system.
function webExport(t) {
  const disk = privateFiles(), seen = { downloads: 0 };
  globalThis.document = { createElement: () => ({ style: {}, click() { seen.downloads += 1; }, remove() {} }), body: { append() {} } };
  t.after(() => { disk.restore(); delete globalThis.document; });
  t.mock.timers.enable({ apis: ["setTimeout"] }); // the five minutes of the temporary file
  const app = page({ bytes: photoBytes(1000) });
  const once = () => app.backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
  return { app, disk, seen, once };
}

test("a second export with photos leaves the first one's temporary file to its own timer", { timeout: 10000 }, async t => {
  const { app, disk, once } = webExport(t);
  await once();
  const [first] = disk.files.keys();
  await once();
  assert.deepEqual(app.seen.alerts, []);
  assert.equal(disk.files.size, 2);
  assert.ok(disk.files.has(first), "its download may still be reading");
  t.mock.timers.tick(5 * 60 * 1000);
  await disk.emptied;
});

test("an expired sign-in while a file is being written stops the export and says so", async t => {
  const { app, disk, seen, once } = webExport(t);
  let hooks, writes = 0;
  globalThis.LifeLedgerCore.store = { onLocalSaveError() {}, subscribe() {} };
  globalThis.LifeLedgerCore.cloud = { connect: given => { hooks = given; } };
  app.bridge.connectData(); // the page's own status callback
  disk.onWrite = () => { writes += 1; hooks.status("auth", "save.authExpired"); };
  await once();
  assert.deepEqual([writes, seen.downloads, [...disk.files.keys()]], [1, 0, []]);
  assert.deepEqual([app.seen.alerts, app.seen.toasts], [["backup.exportSignedOut"], []]);
});

test("an export that finds the sign-in expired takes the earlier download's temporary file too", { timeout: 10000 }, async t => {
  const { app, disk, once } = webExport(t);
  await once();
  assert.equal(disk.files.size, 1);
  app.pageState.photoMemories.readPhotoData = async () => { throw Object.assign(new Error("login required"), { status: 401 }); };
  await once();
  assert.deepEqual(app.seen.alerts, ["backup.exportSignedOut"]);
  await disk.emptied;
});

test("\"Clear this device\" while a file is being written stops the export without a word", async t => {
  const { app, disk, seen, once } = webExport(t);
  disk.onWrite = () => app.settings.clearLocalRecords(); // the question is answered with yes
  await once();
  assert.deepEqual([seen.downloads, [...disk.files.keys()], app.seen.alerts, app.seen.toasts], [0, [], [], []]);
});

test("a cancel between the Mac save window and the first write takes the picked file back", () => withDir(async dir => {
  const made = fakeNative(dir);
  const app = page({ bytes: photoBytes(1000), mac: macBridge(async (command, ...rest) => {
    const answer = await made.invoke(command, ...rest);
    if (command === "backup_pick_export") app.backup.cancelExport();
    return answer;
  }) });
  await app.backup.exportBackup({ scope: "month", month: "2026-03", includePhotos: true });
  made.close();
  assert.deepEqual(made.calls, ["backup_pick_export", "backup_abort_write"]);
  assert.deepEqual([readdirSync(dir), app.seen.alerts, app.seen.toasts], [[], [], []]);
}));
