// Strict, add-only access to stored media (what export and restore will call): the photo walls, the insight
// screenshots and the day photos, on this device and in the cloud. Everything is fictional.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fakeIndexedDB } from "./helpers/fake-idb.mjs";
import { wallStores } from "../ui/wall-store.js";
import { addImage, imageRefs, purgeDeletedImages, readImage } from "../ui/insight-media.js";
import { cloudStore, localStore } from "../ui/photo-media.js";
import { create } from "../ui/photo-memories.js";
import { pageState } from "../ui/page.js";
import { appendWallRows } from "../core/wall-media.js";

const disk = fakeIndexedDB();
const wall = wallStores.wall;
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jpeg = text => new Blob([text], { type: "image/jpeg" });
const item = (n, more) => ({ id: uuid(n), name: `w${n}.jpg`, type: "image/jpeg", blob: jpeg("abc" + n), created: n, x: 10, y: 20, ...more });
const textOf = async blob => blob && blob.text();

let records, writes, calls, answers, redirects;
const cloudEdition = (pulled = true) => { pageState.cloudMode = true; pageState.cloudProvider = "cloudflare"; globalThis.LifeLedgerCloudPulled = pulled; };
const server = (body, { status = 200, type = "application/json", redirected = false } = {}) => {
  const response = new Response(typeof body === "object" && !(body instanceof Blob) ? JSON.stringify(body) : body, { status, headers: { "content-type": type } });
  if (redirected) Object.defineProperty(response, "redirected", { value: true });
  return response;
};
const file = (text, type = "image/jpeg") => server(text, { type });
globalThis.fetch = async (url, options = {}) => {
  calls.push(`${options.method || "GET"} ${url}`);
  redirects.push(options.redirect);
  const answer = answers.shift();
  if (answer instanceof Error) throw answer;
  assert.ok(answer, `unexpected request ${url}`);
  return answer;
};
globalThis.LifeLedgerData = { read: () => records, update: change => { writes += 1; change(records); } };

beforeEach(async () => {
  disk.broken = null;
  pageState.cloudMode = false;
  await Promise.all([wall.store.all(), readImage(uuid(0)).catch(() => {})]);
  disk.clear();
  records = {}; writes = 0; calls = []; answers = []; redirects = [];
  globalThis.LifeLedgerCloudPulled = false;
});

test("a wall is listed without its files, without sample photos, oldest first", async () => {
  await wall.store.put(item(2));
  await wall.store.put(item(1));
  await wall.store.put(item(9, { id: "demo-sunset" }));
  const { seeding, items } = await wall.list();
  assert.equal(seeding, false);
  assert.deepEqual(items.map(row => [row.id, row.name, row.size, row.x, row.y, row.created, "blob" in row]),
    [[uuid(1), "w1.jpg", 4, 10, 20, 1, false], [uuid(2), "w2.jpg", 4, 10, 20, 2, false]]);
  assert.equal(await textOf(await wall.read(items[0])), "abc1");
});

test("a local wall store that cannot be read is an error, never an empty wall", async () => {
  disk.broken = new DOMException("gone", "UnknownError");
  await assert.rejects(wall.list(), { name: "UnknownError" });
  await assert.rejects(wall.read({ id: uuid(1) }), { name: "UnknownError" });
  cloudEdition();
  await assert.rejects(wall.list(), { name: "UnknownError" }); // no cloud list yet: these photos belong to the wall
});

test("a row without a file is a missing picture, not an error and not left out", async () => {
  await wall.store.put(item(1, { blob: undefined }));
  assert.equal(await wall.read({ id: uuid(2) }), null);
  for (const edition of ["local", "seeding"]) {
    if (edition === "seeding") cloudEdition();
    const { items } = await wall.list();
    assert.deepEqual(items.map(row => row.id), [uuid(1)], edition);
    assert.equal(await wall.read(items[0]), null, edition);
  }
  pageState.cloudMode = false;
  await addImage(uuid(1), jpeg("a"));
  disk.rows("life-ledger-insights", "images").set(uuid(1), { id: uuid(1) });
  assert.equal(await readImage(uuid(1)), null);
  const store = localStore(), saved = await store.save("2026-01-01", jpeg("a"), 1, 1);
  delete disk.rows("life-ledger-photos", "photos").get(saved.id).bytes;
  assert.equal(await store.read(saved.id), null);
});

test("the cloud wall before the first pull is an error, with or without a list", async () => {
  cloudEdition(false);
  await assert.rejects(wall.list(), { code: "WALL_NOT_PULLED" });
  records = { wallMedia: { wall: [] } };
  await assert.rejects(wall.list(), { code: "WALL_NOT_PULLED" });
});

test("no cloud list yet: this browser's photos that seeding would upload are the wall", async () => {
  await wall.store.put(item(1));
  await wall.store.put(item(3, { id: "demo-sunset" }));
  await wall.store.put(item(4, { id: "old-shape" }));
  cloudEdition();
  const { seeding, items } = await wall.list();
  assert.equal(seeding, true);
  assert.deepEqual(items.map(row => row.id), [uuid(1)]);
  assert.equal(await textOf(await wall.read(items[0])), "abc1");
  assert.deepEqual(calls, []); // read here, not from the cloud
});

test("an empty cloud list is an empty wall; a list is returned as it is, without sample photos", async () => {
  await wall.store.put(item(1));
  cloudEdition();
  records = { wallMedia: { wall: [] } };
  assert.deepEqual(await wall.list(), { seeding: false, items: [] });
  records.wallMedia.wall = [{ id: uuid(5), created: 5 }, { id: "demo-x", created: 1 }, { id: uuid(4), created: 4 }];
  assert.deepEqual((await wall.list()).items.map(row => row.id), [uuid(5), uuid(4)]);
});

test("a synced record cannot send a read to this device's store", async () => {
  await wall.store.put(item(1, { blob: jpeg("here") }));
  cloudEdition();
  records = { wallMedia: { wall: [{ id: uuid(1), local: true }] } };
  const { items } = await wall.list();
  answers = [file("cloud")];
  assert.equal(await textOf(await wall.read(items[0])), "cloud");
});

test("a redirect is never followed, so a picture is not sent on to another address", async () => {
  cloudEdition();
  const redirect = { type: "opaqueredirect", redirected: false, ok: false, status: 0 };
  answers = [redirect, redirect];
  await assert.rejects(wall.add(item(1)), { code: "MEDIA_REDIRECTED" });
  await assert.rejects(wall.read({ id: uuid(1) }), { code: "MEDIA_REDIRECTED" });
  assert.deepEqual(redirects, ["manual", "manual"]);
});

test("cloud read: present, really absent, and everything else throws", async () => {
  cloudEdition();
  const read = () => wall.read({ id: uuid(1) });
  answers = [file("abc")];
  assert.equal(await textOf(await read()), "abc");
  answers = [server({ code: "WALL_NOT_FOUND" }, { status: 404 })];
  assert.equal(await read(), null);
  answers = [server({}, { status: 404 })];
  await assert.rejects(read(), { status: 404 });
  answers = [server({ code: "PHOTO_MONTHLY_LIMIT" }, { status: 429 })];
  await assert.rejects(read(), { status: 429, code: "PHOTO_MONTHLY_LIMIT" });
  answers = [file("abc"), server("<html>", { type: "text/html" })];
  await read();
  await assert.rejects(read(), /not a media file/); // and nothing is taken from an earlier read
  answers = [server("abc", { type: "image/jpeg", redirected: true })];
  await assert.rejects(read(), { code: "MEDIA_REDIRECTED" });
  answers = [new TypeError("offline")];
  await assert.rejects(read(), TypeError);
  calls = [];
  await assert.rejects(wall.read({ id: "../photos" }), /invalid media id/);
  await assert.rejects(readImage("../photos"), /invalid media id/);
  assert.deepEqual(calls, []);
});

test("adding to a local wall never overwrites", async () => {
  assert.equal(await wall.add({ ...item(1), size: 4, local: true }), "added");
  const stored = disk.rows("life-ledger-wall", "photos").get(uuid(1));
  assert.deepEqual(Object.keys(stored), ["id", "name", "type", "blob", "created", "x", "y"]);
  assert.equal(await wall.add(item(1, { name: "other name" })), "same");
  assert.equal(await wall.add(item(1, { blob: jpeg("abcX") })), "different");
  assert.equal(await wall.add(item(1, { blob: jpeg("longer") })), "different");
  assert.equal(disk.rows("life-ledger-wall", "photos").get(uuid(1)), stored);
});

test("adding fills a row that lost its file, and never changes a row that has one", async () => {
  const walls = () => disk.rows("life-ledger-wall", "photos"), images = () => disk.rows("life-ledger-insights", "images");
  await wall.store.put(item(1, { blob: undefined, name: "kept", x: 1 }));
  assert.equal(await wall.add(item(1, { name: "from the file", x: 99 })), "added");
  const filled = walls().get(uuid(1));
  assert.deepEqual([filled.name, filled.x, filled.y, filled.created, await textOf(filled.blob)], ["kept", 1, 20, 1, "abc1"]);
  assert.equal(await wall.add(item(1, { blob: jpeg("other") })), "different");
  assert.equal(walls().get(uuid(1)), filled);

  images().set(uuid(1), { id: uuid(1), note: "kept" });
  assert.equal(await addImage(uuid(1), jpeg("abc")), "added");
  const image = images().get(uuid(1));
  assert.deepEqual([image.note, await textOf(image.blob)], ["kept", "abc"]);
  assert.equal(await addImage(uuid(1), jpeg("abd")), "different");
  assert.equal(images().get(uuid(1)), image);
});

test("adding to a cloud wall uploads the file only and compares what is already there", async () => {
  cloudEdition();
  answers = [server({ ok: true }, { status: 201 })];
  assert.equal(await wall.add(item(1)), "added");
  answers = [server({ ok: true, existing: true }), file("abc1")];
  assert.equal(await wall.add(item(1)), "same");
  answers = [server({ ok: true, existing: true }), file("abcX")];
  assert.equal(await wall.add(item(1)), "different");
  assert.deepEqual(calls.slice(-2), [`PUT /api/wall/${uuid(1)}`, `GET /api/wall/${uuid(1)}`]);
  assert.equal(writes, 0);
});

test("a refused or unconfirmed upload keeps the server's code and status", async () => {
  cloudEdition();
  for (const [status, code] of [[415, "WALL_TYPE_UNSUPPORTED"], [429, "PHOTO_MONTHLY_LIMIT"], [413, "PHOTO_LIBRARY_FULL"]]) {
    answers = [server({ code }, { status })];
    await assert.rejects(wall.add(item(1)), { status, code });
  }
  answers = [new TypeError("offline")];
  await assert.rejects(wall.add(item(1)), TypeError);
  answers = [server("<html>", { type: "text/html" })];
  await assert.rejects(wall.add(item(1)));
  answers = [server({ ok: true, existing: true }), server({ code: "WALL_NOT_FOUND" }, { status: 404 })];
  await assert.rejects(wall.add(item(1)), /cannot be read/);
});

test("appending to the wall list keeps what is there and makes no empty list", () => {
  const before = { wall: [{ id: uuid(1), x: 1, name: "kept" }], wall2: [] };
  const copy = structuredClone(before);
  const after = appendWallRows(before, { wall: [{ id: uuid(1), x: 99 }, { id: uuid(2), blob: 1, size: 2, local: true }, { id: uuid(2) }], wall2: [{ id: uuid(1) }], wall3: [] });
  assert.deepEqual(after, { wall: [{ id: uuid(1), x: 1, name: "kept" }, { id: uuid(2) }], wall2: [{ id: uuid(1) }] });
  assert.deepEqual(before, copy);
  assert.notEqual(after, before);
  assert.deepEqual(appendWallRows(undefined, { wall: [] }), {});
});

const DAY = 864e5, NOW = 100 * DAY;
const insights = {
  weeks: { w: { items: [
    { id: "kept", images: [{ id: uuid(1), thumb: uuid(2) }] },
    { id: "old", images: [{ id: uuid(1) }, { id: uuid(3) }, { id: "../x" }] },
    { id: "recent", images: [{ id: uuid(4) }] },
  ] } },
  deleted: { old: NOW - 31 * DAY, recent: NOW - DAY },
};

test("image references are listed once, marked when only long-deleted insights are left", () => {
  assert.deepEqual(imageRefs(insights, NOW),
    [{ id: uuid(1), expired: false }, { id: uuid(2), expired: false }, { id: uuid(3), expired: true }, { id: uuid(4), expired: false }]);
});

test("an insight image is read and added with the same outcomes", async () => {
  assert.equal(await readImage(uuid(1)), null);
  assert.equal(await addImage(uuid(1), jpeg("abc")), "added");
  assert.equal(await addImage(uuid(1), jpeg("abc")), "same");
  assert.equal(await addImage(uuid(1), jpeg("abd")), "different");
  assert.equal(await textOf(await readImage(uuid(1))), "abc");
  disk.broken = new DOMException("gone", "UnknownError");
  await assert.rejects(readImage(uuid(1)), { name: "UnknownError" });
  disk.broken = null;
  cloudEdition();
  answers = [server({ ok: true }, { status: 201 }), server({ code: "WALL_NOT_FOUND" }, { status: 404 })];
  assert.equal(await addImage(uuid(1), jpeg("abc")), "added");
  assert.equal(await readImage(uuid(1)), null);
});

test("no screenshot is removed while a restore can still be undone", async () => {
  await addImage(uuid(3), jpeg("abc"));
  let undo = "{}";
  pageState.stateStorage = { getItem: () => undo };
  assert.equal(await purgeDeletedImages(insights, NOW), 0);
  assert.ok(await readImage(uuid(3)));
  undo = null;
  assert.equal(await purgeDeletedImages(insights, NOW), 1);
  assert.equal(await readImage(uuid(3)), null);
});

test("day photos are listed without their bytes, all or a range, in a stable order", async () => {
  const store = localStore();
  await store.save("2026-01-02", jpeg("ccc"), 1, 2, uuid(3), 50);
  await store.save("2026-01-01", jpeg("b"), 1, 2, uuid(2), 70);
  await store.save("2026-01-01", jpeg("aa"), 1, 2, uuid(1), 70);
  const all = await store.entries();
  assert.deepEqual(all.map(p => [p.date, p.backupId, p.createdAt, p.size, p.contentType, "bytes" in p, "url" in p]), [
    ["2026-01-01", uuid(1), 70, 2, "image/jpeg", false, false],
    ["2026-01-01", uuid(2), 70, 1, "image/jpeg", false, false],
    ["2026-01-02", uuid(3), 50, 3, "image/jpeg", false, false],
  ]);
  assert.deepEqual((await store.entries("2026-01-02", "2026-01-31")).map(p => p.backupId), [uuid(3)]);
  assert.deepEqual((await store.list("2026-01-01", "2026-01-01")).map(p => p.backupId), [uuid(1), uuid(2)]);
  assert.equal(await textOf(await store.read(all[0].id)), "aa");
  assert.equal(await store.read("local-none"), null);
  disk.broken = new DOMException("gone", "UnknownError");
  await assert.rejects(store.entries(), { name: "UnknownError" });
  await assert.rejects(store.read(all[0].id), { name: "UnknownError" });
});

test("a photo keeps a valid creation time, otherwise it gets now; one backup is still stored once", async () => {
  const store = localStore(), started = Date.now();
  assert.equal((await store.save("2026-01-01", jpeg("a"), 1, 1, uuid(1), 123)).createdAt, 123);
  assert.equal((await store.save("2026-01-01", jpeg("a"), 1, 1, uuid(1), 456)).createdAt, 123);
  let day = 2;
  for (const time of [undefined, 0, -5, NaN, Infinity, "123"]) {
    assert.ok((await store.save(`2026-01-0${day++}`, jpeg("a"), 1, 1, "", time)).createdAt >= started, String(time));
  }
});

test("a restored day photo keeps the file's time", async () => {
  globalThis.document = { addEventListener() {}, getElementById: () => null };
  const photos = create({ enabled: true, storage: "local", language: "en" });
  await photos.restorePhoto({ date: "2026-02-01", backupId: uuid(1), createdAt: 123, width: 1, height: 1 }, jpeg("a"));
  const [entry] = await photos.listEntries();
  assert.equal(entry.createdAt, 123);
  assert.equal(await textOf(await photos.readPhoto(entry.id)), "a");
  photos.setEnabled(false);
  await assert.rejects(photos.listEntries());
  await assert.rejects(photos.readPhoto(entry.id));
});

test("the cloud photo list is complete or an error", async () => {
  const store = cloudStore(), photo = { id: uuid(1), backupId: uuid(1), date: "2026-01-01", createdAt: 1, url: "/x" };
  answers = [server({ photos: [photo], more: true }), server({ photos: [], more: false })];
  assert.equal((await store.list("2026-01-01", "2026-01-31")).length, 1);
  answers = Array.from({ length: 50 }, () => server({ photos: [photo], more: true }));
  await assert.rejects(store.list("2026-01-01", "2026-01-31"), { code: "PHOTO_LIST_INCOMPLETE" });
  answers = [server({ photos: [photo] })];
  assert.equal("url" in (await store.entries())[0], false);
  assert.match(calls.at(-1), /from=0000-01-01&to=9999-12-31/);
  // The sign-in page, answering in place or by a redirect.
  for (const signIn of [server("<html>", { type: "text/html" }), { type: "opaqueredirect", redirected: false, ok: false, status: 0 }]) {
    answers = [signIn];
    await assert.rejects(store.entries(), { code: "MEDIA_REDIRECTED" });
  }
});

test("cloud photo read: present, really absent, and everything else throws", async () => {
  const read = () => cloudStore().read(uuid(1));
  answers = [file("abc")];
  assert.equal(await textOf(await read()), "abc");
  for (const code of ["PHOTO_NOT_FOUND", "PHOTO_OBJECT_MISSING"]) {
    answers = [server({ code }, { status: 404 })];
    assert.equal(await read(), null);
  }
  answers = [server({}, { status: 401 })];
  await assert.rejects(read(), { status: 401 });
  answers = [server("<html>", { type: "text/html" })];
  await assert.rejects(read());
});

test("a cloud photo counts as saved only when the server confirms it", async () => {
  const save = () => cloudStore().save("2026-01-01", jpeg("a"), 1, 1, uuid(1));
  const signIn = () => server("<html>sign in</html>", { type: "text/html" });
  answers = [signIn()];
  await assert.rejects(save());
  answers = [server({ photo: {} })];
  await assert.rejects(save());
  answers = [{ type: "opaqueredirect", redirected: false, ok: false, status: 0 }];
  await assert.rejects(save(), { code: "MEDIA_REDIRECTED" });
  answers = [server({ code: "PHOTO_DAY_LIMIT" }, { status: 409 })];
  await assert.rejects(save(), { status: 409, code: "PHOTO_DAY_LIMIT" });
  answers = [server({ photo: { id: uuid(1) } }, { status: 201 })];
  assert.equal((await save()).id, uuid(1));

  // A restore of a day that is not the open one shows nothing: only the rejection stops it replacing the records.
  globalThis.document = { addEventListener() {}, getElementById: () => null };
  const photos = create({ enabled: true, storage: "cloud", language: "en" });
  answers = [signIn()];
  await assert.rejects(photos.restorePhoto({ date: "2026-02-01", backupId: uuid(1), width: 1, height: 1 }, jpeg("a")));
});
