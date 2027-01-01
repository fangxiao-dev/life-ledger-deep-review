// Putting the media of a bundle back (ui/media-restore.js): only adding, and before anything touches the records. The
// stores are the real ones on an in-memory IndexedDB; the hosted edition talks to the real handlers of src/wall.js
// and src/photos.js, on SQLite and an in-memory bucket. Everything is fictional.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as coreBackup from "../core/backup.js";
import { translate } from "../core/i18n.js";
import { createCloudSyncRuntime } from "../core/sync.js";
import { restoredRecords, undoneRecords, readUndoCopy } from "../core/restore.js";
import { handlePhotoRequest, PhotoRequestError } from "../src/photos.js";
import { handleWallRequest, WALL_TYPES } from "../src/wall.js";
import { addImage, readImage } from "../ui/insight-media.js";
import * as mediaRestore from "../ui/media-restore.js";
import { pageState } from "../ui/page.js";
import { create } from "../ui/photo-memories.js";
import * as splashMedia from "../ui/splash-media.js";
import { wallStores } from "../ui/wall-store.js";
import { fakeIndexedDB } from "./helpers/fake-idb.mjs";

globalThis.window = globalThis;
await import("../core/media-backup.js");
globalThis.document = { addEventListener() {}, getElementById: () => null };
globalThis.LifeLedgerCore = {
  backup: coreBackup,
  i18n: { translate: (lang, path, vars = {}) => (vars.n === undefined ? path : `${path}:${vars.i ? `${vars.i}/` : ""}${vars.n}`) },
};
let records, writes;
globalThis.LifeLedgerData = { read: () => records, update: change => { writes += 1; change(records); } };

const { CLOUD_TYPES, leftOut, mediaQuestion, restoreMedia } = mediaRestore;
const disk = fakeIndexedDB();
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const JPEG = [0xff, 0xd8, 0xff], PNG = [0x89, 0x50, 0x4e, 0x47], MP4 = [0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70];
const bytes = (head, seed, length = 40) => Uint8Array.from({ length }, (_, i) => head[i] ?? (i * 7 + seed) % 256);

// ---- The stand-in for the cloud.
let db, bucket, requests, refuse;
function cloud() {
  db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0005_photo_attachments.sql", import.meta.url), "utf8"));
  bucket = new Map();
}
const env = {
  DB: { prepare: sql => ({ bind: (...args) => ({
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ success: true, meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  }) }) },
  PHOTOS: {
    head: async key => bucket.get(key) ?? null,
    get: async key => bucket.get(key) ?? null,
    put: async (key, body, { httpMetadata }) => { bucket.set(key, { body: new Uint8Array(body), size: body.byteLength, httpMetadata, httpEtag: "e" }); },
    delete: async key => { bucket.delete(key); },
  },
};
globalThis.fetch = async (url, options = {}) => {
  requests.push(`${options.method || "GET"} ${url}`);
  const refused = refuse?.(requests.length, options.method || "GET", url);
  if (refused) { if (refused instanceof Error) throw refused; return refused; }
  const request = new Request(new URL(url, "http://cloud.test"), options);
  try {
    return await (url.startsWith("/api/wall/") ? handleWallRequest : handlePhotoRequest)(request, env, "k".repeat(64));
  } catch (error) {
    if (!(error instanceof PhotoRequestError)) throw error;
    return Response.json({ error: error.message, code: error.code }, { status: error.status });
  }
};
const serverFile = id => bucket.get(`${"k".repeat(24)}/wall/${id}`)?.body;

const edition = hosted => {
  pageState.cloudMode = hosted;
  pageState.cloudProvider = hosted ? "cloudflare" : "local";
  globalThis.LifeLedgerCloudPulled = hosted;
  pageState.photoMemories = create({ enabled: true, storage: hosted ? "cloudflare" : "local", language: "en" });
};

beforeEach(async () => {
  disk.broken = null;
  edition(false);
  await Promise.all([...Object.values(wallStores).map(wall => wall.store.all()), readImage(uuid(0)), splashMedia.list(), pageState.photoMemories.listEntries()]);
  disk.clear();
  cloud();
  records = {}; writes = 0; requests = []; refuse = null;
});

// ---- Bundles.
const dayPhoto = (n, date = "2026-08-12") => ({ id: `p${n}`, backupId: `local-abc-${n}`, date, contentType: "image/jpeg", width: 8, height: 6, createdAt: 100 + n, content: bytes(JPEG, n) });
const wallItem = (n, wall = "wall", more) => ({ id: uuid(n), date: "__wall__", wall, name: `w${n}.jpg`, contentType: "image/jpeg", createdAt: 200 + n, x: 10, y: 90, content: bytes(JPEG, n), ...more });
const insight = n => ({ id: uuid(n), date: "__insight__", contentType: "image/png", createdAt: 0, content: bytes(PNG, n) });
const splash = (id, seed = 5) => ({ id, backupId: id, date: "__splash_image__", name: "Scene.png", contentType: "image/png", createdAt: 7, content: bytes(PNG, seed) });
const EVERY = [dayPhoto(1), dayPhoto(2), wallItem(11), wallItem(12, "wall2", { contentType: "video/mp4", name: "v.mp4", content: bytes(MP4, 12) }), insight(21), splash("img-1")];

async function bundle(photos, missing) {
  const blob = await LifeLedgerMediaBackup.createBundle({ data: {} }, photos.map(({ content, ...photo }) => ({ ...photo, size: content.length, read: async () => new Blob([content], { type: photo.contentType }) })), undefined, missing);
  return LifeLedgerMediaBackup.parseBundle(blob);
}
const restore = async (photos, say) => restoreMedia(await bundle(photos), undefined, say);
const bytesOf = async blob => blob && new Uint8Array(await blob.arrayBuffer());

// Everything stored on this device, as { kind, id, bytes }.
async function stored() {
  const out = [];
  for (const [wall, files] of Object.entries(wallStores)) for (const row of await files.store.all()) out.push([wall, row.id, await bytesOf(row.blob)]);
  for (const row of await pageState.photoMemories.listEntries()) out.push(["day", row.backupId, await bytesOf(await pageState.photoMemories.readPhoto(row.id))]);
  for (const id of [uuid(21)]) { const blob = await readImage(id); if (blob) out.push(["insight", id, await bytesOf(blob)]); }
  for (const row of await splashMedia.list()) out.push(["splash", row.id, new Uint8Array(row.bytes)]);
  return out.sort((a, b) => `${a[0]} ${a[1]}`.localeCompare(`${b[0]} ${b[1]}`));
}
const wanted = photos => photos.map(photo => [photo.wall || { "__insight__": "insight", "__splash_image__": "splash" }[photo.date] || "day", photo.date.startsWith("__") ? photo.id : photo.backupId, photo.content])
  .sort((a, b) => `${a[0]} ${a[1]}`.localeCompare(`${b[0]} ${b[1]}`));

test("this device: every kind is stored, byte for byte and with its place, and a second restore adds none", async () => {
  for (let round = 0; round < 2; round++) {
    const done = await restore(EVERY);
    assert.deepEqual(done, { rows: {}, left: { day: 0, type: 0, different: 0 }, stored: 6 });
    assert.deepEqual(await stored(), wanted(EVERY));
  }
  assert.deepEqual((await wallStores.wall2.list()).items, [{ id: uuid(12), name: "v.mp4", type: "video/mp4", created: 212, x: 10, y: 90, size: 40, local: true }]);
  assert.equal(writes, 0, "local editions never write the wall list");
});

test("this device: what is here under the same id stays, and is counted", async () => {
  await wallStores.wall.add({ id: uuid(11), name: "here", type: "image/jpeg", blob: new Blob(["here"]), created: 1, x: 1, y: 2 });
  await addImage(uuid(21), new Blob(["here"]));
  await splashMedia.put({ id: "img-1", kind: "image", name: "here", bytes: new TextEncoder().encode("here").buffer, createdAt: 1 });
  const done = await restore(EVERY);
  assert.deepEqual(done.left, { day: 0, type: 0, different: 3 });
  assert.equal(done.stored, 3);
  assert.equal(await (await wallStores.wall.read({ id: uuid(11) })).text(), "here");
  assert.equal(await (await readImage(uuid(21))).text(), "here");
  assert.deepEqual((await splashMedia.list()).map(row => [row.name, new TextDecoder().decode(row.bytes)]), [["here", "here"]]);
  assert.equal(leftOut(done.left), "toast.restored\nbackup.mediaDifferent:3");
});

test("this device: a wall keeps all it has; fifteen items and ten more are twenty-five", async () => {
  for (let n = 100; n < 115; n++) await wallStores.wall.add({ id: uuid(n), name: "here", type: "image/jpeg", blob: new Blob(["h"]), created: n, x: 1, y: 2 });
  await restore(Array.from({ length: 10 }, (_, i) => wallItem(200 + i)));
  assert.equal((await wallStores.wall.list()).items.length, 25);
});

test("a full day is skipped and counted; the question says so beforehand and 0 once the photos are here", async () => {
  const save = n => pageState.photoMemories.restorePhoto(dayPhoto(n), new Blob([dayPhoto(n).content]));
  await save(1);
  await save(9);
  const file = await bundle([dayPhoto(1), dayPhoto(3), dayPhoto(4), dayPhoto(5, "2026-08-13")]);
  assert.equal(await mediaQuestion(file), "backup.mediaNoRoom:1");
  const done = await restoreMedia(file);
  assert.deepEqual([done.left.day, done.stored], [1, 3]);
  assert.equal(leftOut(done.left), "backup.mediaDayFull:1");
  assert.equal(await mediaQuestion(await bundle([dayPhoto(1), dayPhoto(3), dayPhoto(5, "2026-08-13")])), "", "a second try");
  assert.equal(await mediaQuestion(null), "");
});

test("the question cannot be worked out when the photos here cannot be read", async () => {
  disk.broken = new DOMException("gone", "UnknownError");
  await assert.rejects(mediaQuestion(await bundle([dayPhoto(1)])), { name: "UnknownError" });
});

test("this device: a failure at any file stops the restore, and the next try completes without doubles", async () => {
  for (let at = 1; at <= EVERY.length; at++) {
    let calls = 0;
    await assert.rejects(restore(EVERY, text => { if (text.startsWith("backup.mediaProgress") && ++calls === at) disk.broken = new DOMException("full", "QuotaExceededError"); }), error => {
      assert.equal(error.notice, at > 1 ? "backup.siteFull\nbackup.mediaKept" : "backup.siteFull", `at ${at}`);
      return true;
    });
    disk.broken = null;
  }
  assert.equal((await restore(EVERY)).stored, 6);
  assert.deepEqual(await stored(), wanted(EVERY));
  assert.equal(writes, 0);
});

test("too little space stops before the first file; what is stored already does not count", async t => {
  let quota = 100;
  Object.defineProperty(navigator, "storage", { configurable: true, value: { estimate: async () => ({ quota, usage: 0 }) } });
  t.after(() => { delete navigator.storage; });
  await assert.rejects(restore(EVERY), { notice: "backup.siteFull" });
  assert.deepEqual(await stored(), []);
  quota = 10_000;
  await restore(EVERY);
  quota = 1;
  assert.equal((await restore(EVERY)).stored, 6);
});

// WebKit after a file in the private file system: far more used than the quota, and no usageDetails.
test("this device: a usage without usageDetails does not refuse a restore that fits the quota", async t => {
  let estimate;
  Object.defineProperty(navigator, "storage", { configurable: true, value: { estimate: async () => estimate } });
  t.after(() => { delete navigator.storage; });
  for (const refused of [{ quota: 10_000, usage: 31_000, usageDetails: {} }, { quota: 100, usage: 0 }, { quota: 100, usage: 0, usageDetails: {} }]) {
    estimate = refused;
    await assert.rejects(restore(EVERY), { notice: "backup.siteFull" }, JSON.stringify(refused));
    assert.deepEqual(await stored(), []);
  }
  estimate = { quota: 10_000, usage: 31_000 };
  assert.equal((await restore(EVERY)).stored, 6);
});

test("this device: restoring photos of many days makes no object URL until a photo is shown", async t => {
  const made = t.mock.method(URL, "createObjectURL");
  await pageState.photoMemories.load("2026-08-01"); // the day that is open
  await restore(Array.from({ length: 20 }, (_, i) => dayPhoto(i + 1, `2026-08-${String(i + 2).padStart(2, "0")}`)));
  assert.equal(made.mock.callCount(), 0);
  const [row] = await pageState.photoMemories.listRange("2026-08-02", "2026-08-02");
  assert.equal(made.mock.callCount(), 0);
  assert.match(row.url, /^blob:/);
  assert.equal(row.url, row.url);
  assert.equal(made.mock.callCount(), 1);
});

test("a damaged entry stops before the first write", async () => {
  const media = await bundle(EVERY);
  media.entries.at(-1).blob = { arrayBuffer: async () => { throw new DOMException("gone", "NotReadableError"); } };
  await assert.rejects(restoreMedia(media), { notice: "backup.mediaBroken" });
  assert.deepEqual(await stored(), []);
});

// The native picker's bridge: `files` is what each successive open reads.
function bridge(...files) {
  let bytesNow, at;
  return {
    rawBytes: true, documentLength: async () => ({ length: files[0].length }),
    openRead: async () => { bytesNow = files.length > 1 ? files.shift() : files[0]; at = 0; return { handle: 1 }; },
    readChunk: async (handle, max) => { const data = bytesNow.subarray(at, at + max); at += data.length; return { done: !data.length, data }; },
    closeRead: async () => ({}),
  };
}
const fileOf = async photos => new Uint8Array(await (await LifeLedgerMediaBackup.createBundle({ data: {} }, photos.map(({ content, ...photo }) => ({ ...photo, size: content.length, read: async () => new Blob([content]) })))).arrayBuffer());

test("native picker: the confirmed file is restored; one swapped before or between the passes writes nothing", async () => {
  const good = await fileOf(EVERY), manifest = (await LifeLedgerMediaBackup.parseBundle(new Blob([good]))).manifest;
  const other = Buffer.from(Buffer.from(good).toString("latin1").replace("w11.jpg", "w99.jpg"), "latin1");
  const media = { manifest, androidUri: "x", androidImport: true };
  for (const files of [[other], [good, other]]) {
    await assert.rejects(restoreMedia(media, bridge(...files)), { notice: "backup.mediaBroken" });
    assert.deepEqual(await stored(), []);
  }
  assert.equal((await restoreMedia(media, bridge(good))).stored, 6);
  assert.deepEqual(await stored(), wanted(EVERY));
});

// ---- Hosted edition.
const HOSTED = [dayPhoto(1), wallItem(11), wallItem(12, "wall2"), insight(21), splash("img-1")];
const listed = id => ({ id, name: "x", type: "image/jpeg", created: 1, x: 50, y: 50 });

test("hosted: files go to the cloud and the rows are handed back, not written; a second restore adds none", async () => {
  edition(true);
  records = { wallMedia: { wall: [], wall2: [] } };
  for (let round = 0; round < 2; round++) {
    const done = await restore(HOSTED);
    assert.deepEqual(done.rows, {
      wall: [{ id: uuid(11), name: "w11.jpg", type: "image/jpeg", created: 211, x: 10, y: 90 }],
      wall2: [{ id: uuid(12), name: "w12.jpg", type: "image/jpeg", created: 212, x: 10, y: 90 }],
    });
    assert.equal(done.stored, 5);
    assert.equal(bucket.size, 4, "two wall items, one insight, one day photo; the quote's stay on the device");
  }
  assert.equal(writes, 0);
  assert.equal((await splashMedia.list()).length, 1);
});

test("hosted: a wall without a list takes this device's photos along, before the file's; other walls are left alone", async () => {
  await wallStores.wall.add({ id: uuid(1), name: "mine", type: "image/jpeg", blob: new Blob([bytes(JPEG, 1)]), created: 5, x: 1, y: 2 });
  await wallStores.wall.store.put({ id: uuid(2), name: "lost", type: "image/jpeg", created: 6 });
  await wallStores.wall.store.put({ id: "demo-sunset", name: "sample", type: "image/jpeg", blob: new Blob([bytes(JPEG, 3)]), created: 7 });
  await wallStores.wall2.add({ id: uuid(4), name: "other", type: "image/jpeg", blob: new Blob([bytes(JPEG, 4)]), created: 8, x: 1, y: 2 });
  edition(true);
  records = { wallMedia: { wall2: [listed(uuid(12))] } };
  const done = await restore([wallItem(11), wallItem(12, "wall2")]);
  assert.deepEqual(done.rows.wall.map(row => row.id), [uuid(1), uuid(11)]);
  assert.equal(serverFile(uuid(1)).length, 40);
  assert.equal(serverFile(uuid(4)), undefined, "the file adds nothing new to wall2");
  assert.equal(done.stored, 2);
});

test("hosted: a photo of this device that cannot be uploaded stops the restore", async () => {
  await wallStores.wall.add({ id: uuid(1), name: "mine", type: "image/jpeg", blob: new Blob([bytes(JPEG, 1)]), created: 5, x: 1, y: 2 });
  edition(true);
  refuse = (n, method, url) => url.endsWith(uuid(1)) && new TypeError("offline");
  await assert.rejects(restore([wallItem(11)]), { notice: "backup.mediaOffline\nbackup.mediaKept" });
  assert.equal(serverFile(uuid(1)), undefined);
});

const mine = (n, seed = n) => wallStores.wall.add({ id: uuid(n), name: `mine${n}.jpg`, type: "image/jpeg", blob: new Blob([bytes(JPEG, seed)]), created: n, x: 1, y: 2 });

test("hosted: this device's photos stay here when nothing of the file reaches their wall", async () => {
  await mine(1);
  edition(true);
  records = { wallMedia: {} };
  const done = await restore([wallItem(11, "wall", { contentType: "image/avif" })]);
  assert.deepEqual([done.rows, done.left.type, bucket.size], [{}, 1, 0]);
});

test("hosted: a photo of this device whose id holds another picture in the cloud stops the restore and is not listed", async () => {
  await mine(1);
  edition(true);
  records = { wallMedia: {} };
  await wallStores.wall.add({ id: uuid(1), type: "image/jpeg", blob: new Blob([bytes(JPEG, 99)]) });
  await assert.rejects(restore([wallItem(11)]), { notice: "backup.mediaWallConflict\nbackup.mediaKept" });
  assert.deepEqual(serverFile(uuid(1)), bytes(JPEG, 99));
});

test("hosted: other bytes in the file under the id of a photo waiting here do not take its place in the cloud", async () => {
  await mine(1);
  edition(true);
  records = { wallMedia: {} };
  const done = await restore([wallItem(1, "wall", { content: bytes(JPEG, 50) }), wallItem(11)]);
  assert.deepEqual([done.rows.wall.map(row => row.name), done.left.different], [["mine1.jpg", "w11.jpg"], 1]);
  assert.deepEqual(serverFile(uuid(1)), bytes(JPEG, 1));
});

test("hosted: the question says how many of this device's photos go up too", async () => {
  await mine(1);
  await mine(2);
  await wallStores.wall.store.put({ id: uuid(3), name: "lost", type: "image/jpeg", created: 3 });
  edition(true);
  records = { wallMedia: {} };
  assert.equal(await mediaQuestion(await bundle([wallItem(11)])), "backup.mediaAlsoUpload:2");
  assert.equal(await mediaQuestion(await bundle([wallItem(11, "wall", { contentType: "image/avif" })])), "backup.mediaTypeAsk:1");
  records = { wallMedia: { wall: [] } };
  assert.equal(await mediaQuestion(await bundle([wallItem(11)])), "");
  assert.equal(bucket.size, 0, "asking uploads nothing");
});

test("hosted: why the question could not be worked out: no connection, signed out, or only that", async () => {
  edition(true);
  const file = await bundle([dayPhoto(1)]);
  const redirected = () => { const response = Response.json({}); Object.defineProperty(response, "redirected", { value: true }); return response; };
  for (const [answer, reason] of [
    [() => new TypeError("offline"), "mediaOffline"],
    [redirected, "mediaSignedOut"],
    [() => new Response("<html>sign in</html>", { headers: { "content-type": "text/html; charset=utf-8" } }), "mediaSignedOut"],
    [() => Response.json({ error: "login required" }, { status: 401 }), "mediaSignedOut"],
    [() => Response.json({ error: "down" }, { status: 503 }), "mediaNoCheck"],
  ]) {
    refuse = answer;
    const error = await mediaQuestion(file).then(() => assert.fail("the question was answered"), error => error);
    assert.equal(mediaRestore.uncheckedText(error), `backup.${reason}`);
  }
});

test("hosted: a new account, whose first pull found nothing, restores walls without a reload", async t => {
  edition(true);
  globalThis.LifeLedgerCloudPulled = false; // only a pull that brought records sets it
  const runtime = createCloudSyncRuntime({ getCloudMode: () => true, getAuthExpired: () => false });
  await runtime.pullLifecycle({ performGet: async () => "missing", performMissingInit: async () => true });
  globalThis.LifeLedgerCore.cloud = { syncReady: () => runtime.state.syncReady };
  t.after(() => { delete globalThis.LifeLedgerCore.cloud; });
  assert.equal((await restore([wallItem(11)])).rows.wall.length, 1);
});

test("hosted: a wall that cannot be read yet stops before anything is written", async () => {
  edition(true);
  globalThis.LifeLedgerCloudPulled = false;
  await assert.rejects(restore(HOSTED), { notice: "backup.mediaWallFirst" });
  assert.deepEqual([requests, bucket.size, await splashMedia.list()], [[], 0, []]);
});

test("hosted: other bytes under an id that is not listed stay, and the item is counted and not listed", async () => {
  edition(true);
  records = { wallMedia: { wall: [] } };
  await wallStores.wall.add({ id: uuid(11), type: "image/jpeg", blob: new Blob([bytes(JPEG, 99)]) });
  const done = await restore([wallItem(11)]);
  assert.deepEqual([done.rows, done.left.different, done.stored], [{}, 1, 0]);
  assert.deepEqual(serverFile(uuid(11)), bytes(JPEG, 99));
});

test("hosted: a type the server does not take is counted; the question names the ones that show beforehand", async () => {
  edition(true);
  records = { wallMedia: { wall: [] } };
  const file = await bundle([wallItem(11, "wall", { contentType: "image/avif" }), wallItem(12, "wall", { contentType: "image/png" }), wallItem(13)]);
  assert.equal(await mediaQuestion(file), "backup.mediaTypeAsk:1");
  const done = await restoreMedia(file);
  assert.deepEqual([done.rows.wall.map(row => row.id), done.left.type], [[uuid(13)], 2]);
  assert.equal(leftOut(done.left), "toast.restored\nbackup.mediaTypeLeft:2");
  assert.deepEqual(CLOUD_TYPES, WALL_TYPES);
});

test("hosted: a used-up allowance, a full library and a lost sign-in are named", async () => {
  edition(true);
  records = { wallMedia: { wall: [] } };
  db.exec(`INSERT INTO photo_usage VALUES ('__life_ledger_photo_bucket__', 8000000000, 0)`);
  await assert.rejects(restore([wallItem(11)]), { notice: "backup.mediaCloudFull" });
  db.exec("DELETE FROM photo_usage");
  db.exec(`INSERT OR REPLACE INTO photo_operation_usage VALUES ('${new Date().toISOString().slice(0, 7)}', 10000, 0, 0)`);
  await assert.rejects(restore([wallItem(11)]), { notice: "backup.mediaCloudFull" });
  refuse = () => Response.json({ error: "login required" }, { status: 401 });
  await assert.rejects(restore([wallItem(11)]), { notice: "backup.mediaSignedOut" });
  assert.equal(writes, 0);
});

test("hosted: the connection lost at any request leaves the records and the list, and the next tries complete", async () => {
  await wallStores.wall.add({ id: uuid(1), name: "mine", type: "image/jpeg", blob: new Blob([bytes(JPEG, 1)]), created: 5, x: 1, y: 2 });
  edition(true);
  const media = await bundle(HOSTED);
  let done;
  for (let at = 1; !done; at++) {
    requests = [];
    refuse = n => n === at && new TypeError("offline");
    done = await restoreMedia(media).catch(error => { assert.match(error.notice, /^backup\.mediaOffline/, String(error)); return null; });
    assert.equal(writes, 0);
    assert.deepEqual(records, {});
    assert.ok(at < 40, "never completed");
  }
  assert.deepEqual(done.rows.wall.map(row => row.id), [uuid(1), uuid(11)]);
  assert.equal(bucket.size, 5, "each file once");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM photo_attachments").get().n, 1);
});

test("the progress says when the file is checked, counts its items, and then this device's own wall photos", async () => {
  const said = [], say = text => said.push(text);
  await restore([wallItem(11), splash("img-1")], say);
  assert.deepEqual(said, ["backup.mediaChecking", "backup.mediaProgress:1/2", "backup.mediaProgress:2/2"]);
  await mine(1);
  await mine(2);
  edition(true);
  records = { wallMedia: {} };
  said.length = 0;
  await restore([wallItem(12)], say);
  assert.deepEqual(said, ["backup.mediaChecking", "backup.mediaProgress:1/1", "backup.mediaOwnProgress:1/3", "backup.mediaOwnProgress:2/3", "backup.mediaOwnProgress:3/3"]);
});

test("several reasons at once are listed after a sentence that promises nothing, in all three languages", t => {
  const stub = globalThis.LifeLedgerCore.i18n;
  globalThis.LifeLedgerCore.i18n = { translate };
  t.after(() => { globalThis.LifeLedgerCore.i18n = stub; pageState.currentLang = undefined; });
  const said = (lang, left) => { pageState.currentLang = lang; return leftOut({ day: 0, type: 0, different: 0, ...left }).split("\n"); };
  assert.deepEqual(said("zh", { day: 1, type: 2, different: 3 }), ["备份已恢复", "有 1 张照片没有恢复：那一天已经有 3 张照片。",
    "有 3 项没有恢复：这里已经有同一编号但内容不同的文件，保留了原来的。", "有 2 项没有恢复：这里存不了它的格式。"]);
  assert.deepEqual(said("en", { day: 1, type: 2 }), ["Backup restored", "1 photo(s) were not restored: that day already has three photos.",
    "2 item(s) were not restored: their format cannot be stored here."]);
  assert.deepEqual(said("de", { day: 1, different: 3 }), ["Sicherung wiederhergestellt", "1 Foto(s) nicht wiederhergestellt: Der Tag hat bereits drei Fotos.",
    "3 Element(e) nicht wiederhergestellt: Hier liegt bereits eine andere Datei mit derselben Kennung; sie bleibt."]);
  assert.deepEqual(said("en", { day: 2 }), ["Everything else was restored; 2 photo(s) were left out because that day already has three photos."]);
});

// ---- The one write of the records.
const memory = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }; };
const picked = { scope: "all", data: { habits: [], logs: {} }, preferences: null };

test("the rows go at the end of the list as it is at the write, once; undo keeps the list", () => {
  const storage = memory(), row = n => ({ ...listed(uuid(n)), x: n });
  const current = { habits: [], logs: {}, wallMedia: { wall: [row(1), row(2)] } };
  const next = restoredRecords({ picked, current, storage, cloud: true, wallRows: { wall: [row(2), { ...row(3), local: true, size: 4 }], wall2: [row(4)] } });
  assert.deepEqual(next.records.wallMedia, { wall: [row(1), row(2), row(3)], wall2: [row(4)] });
  const copy = readUndoCopy(JSON.stringify(next.undoCopy));
  assert.deepEqual(undoneRecords({ copy, current: next.records, storage, cloud: true }).records.wallMedia, next.records.wallMedia);
  const without = restoredRecords({ picked, current: { habits: [], logs: {} }, storage, cloud: true });
  assert.equal("wallMedia" in without.records, false, "no list is made up");
});
