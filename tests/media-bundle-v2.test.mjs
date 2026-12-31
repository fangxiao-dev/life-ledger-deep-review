// Media bundle version 2: the opening quote's pictures and music travel with the day photos. Everything is fictional.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const NOW = Date.UTC(2026, 11, 30, 12);
class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [NOW])); } }
function load(file) {
  const root = {};
  vm.runInNewContext(fs.readFileSync(new URL(file, import.meta.url), "utf8"), {
    window: root, TextEncoder, TextDecoder, Blob, Uint8Array, DataView, JSON, Error, Date: FixedDate, fetch: () => { throw new Error("unexpected fetch"); },
  });
  return root.LifeLedgerMediaBackup;
}
const api = load("../core/media-backup.js"), released = load("./fixtures/media-backup-v1.js");

const bytes = (length, seed) => Uint8Array.from({ length }, (_, i) => (i * 31 + seed) % 256);
const backup = { format: "life-ledger-backup", schemaVersion: 4, scope: "all", data: { habits: [], logs: {} } };
const DAY = { id: "p1", backupId: "day-1", date: "2026-08-12", contentType: "image/webp", width: 8, height: 6, createdAt: 5, content: bytes(300, 1) };
const IMAGE = { id: "img-1", backupId: "img-1", date: "__splash_image__", name: "Example scene.png", contentType: "image/png", width: 4, height: 3, createdAt: 7, content: bytes(70_000, 2) };
const AUDIO = { id: "aud-1", backupId: "aud-1", date: "__splash_audio__", contentType: "audio/mpeg", width: 0, height: 0, createdAt: 9, content: bytes(130_000, 3) };
const create = (photos, writer = api, types = {}) => writer.createBundle(backup, photos.map(({ content, ...photo }) => ({ ...photo, url: photo.id })), async id => {
  const photo = photos.find(item => item.id === id);
  return new Response(new Blob([photo.content], { type: types[id] ?? photo.contentType }));
});
const hash = async data => createHash("sha256").update(Buffer.from(data instanceof Blob ? await data.arrayBuffer() : data)).digest("hex");
const source = data => { let at = 0; return { async read(n) { const part = data.subarray(at, at + n); at += part.length; return part; } }; };
// A bundle with a hand-written manifest, for files this version would never write itself.
function forge(photos, version = 2, change = manifest => manifest, extra = 0) {
  const manifest = change({ format: "life-ledger-media-backup", version, exportedAt: "2026-12-30T12:00:00.000Z", backup, photos: photos.map(({ content, ...photo }) => ({ size: content.length, ...photo })) });
  const json = new TextEncoder().encode(JSON.stringify(manifest)), length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, json.length, true);
  return new Blob([api.MAGIC_TEXT, length, json, ...photos.map(photo => photo.content), new Uint8Array(extra)]);
}
const without = (photo, key) => { const { [key]: _, ...rest } = photo; return rest; };
async function refused(bundle, pattern, label) {
  const data = new Uint8Array(await bundle.arrayBuffer());
  await assert.rejects(api.parseBundle(bundle), pattern, `${label}: file`);
  await assert.rejects(api.parseBundlePreview(source(data), data.length), pattern, `${label}: stream`);
}

test("without opening-quote media a bundle is version 1, byte for byte as released", async () => {
  for (const photos of [[], [DAY], [DAY, { ...DAY, id: "p2", backupId: undefined, date: "2026-08-13", name: "not written", contentType: "" }]]) {
    const now = await create(photos), before = await create(photos, released);
    assert.equal(await hash(now), await hash(before));
    assert.equal((await released.parseBundle(now)).manifest.version, 1);
  }
});

test("pictures and music round-trip in version 2 with identical content, read whole or as a stream", async () => {
  const photos = [DAY, IMAGE, AUDIO], bundle = await create(photos), data = new Uint8Array(await bundle.arrayBuffer());
  const whole = await api.parseBundle(bundle), stream = await api.parseBundleStream(source(data), data.length);
  assert.equal(whole.manifest.version, 2);
  assert.equal(whole.manifest.backup.schemaVersion, 4);
  for (const [i, photo] of photos.entries()) {
    assert.equal(await hash(whole.entries[i].blob), await hash(photo.content), photo.id);
    assert.equal(await hash(await stream.entries[i].readBlob()), await hash(photo.content), `${photo.id}: stream`);
    assert.equal(whole.entries[i].blob.type, photo.contentType);
    assert.equal(api.isSplashEntry(whole.entries[i].photo), photo !== DAY);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(whole.manifest.photos)), photos.map(({ content, ...photo }) => ({ ...photo, size: content.length })));
  assert.equal((await api.parseBundlePreview(source(data), data.length)).photos.length, 3);
});

test("a build that knows version 1 only refuses version 2 outright", async () => {
  const bundle = await create([IMAGE]), data = new Uint8Array(await bundle.arrayBuffer());
  await assert.rejects(released.parseBundle(bundle), /Unsupported media backup/);
  await assert.rejects(released.parseBundlePreview(source(data), data.length), /Unsupported media backup/);
});

test("one wrong entry refuses the whole version 2 file", async () => {
  const cases = {
    "picture that is audio": { ...IMAGE, contentType: "audio/mpeg" }, "music that is a picture": { ...AUDIO, contentType: "image/png" },
    "music without a type": without(AUDIO, "contentType"), "web page as music": { ...AUDIO, contentType: "text/html" },
    "unknown mark": { ...IMAGE, date: "__splash_video__" }, "no date": without(DAY, "date"), "impossible day": { ...DAY, date: "2026-02-30" },
    "impossible month": { ...DAY, date: "2026-13-01" }, "date with a time": { ...DAY, date: "2026-08-12T10:00" }, "date in a list": { ...DAY, date: ["2026-08-12"] },
    "no backup id": without(IMAGE, "backupId"), "blank backup id": { ...IMAGE, backupId: " " }, "same id twice": { ...IMAGE, id: "other", backupId: AUDIO.backupId },
    "mark in a list": { ...AUDIO, backupId: "aud-2", date: ["__splash_audio__"] }, "type in a list": { ...IMAGE, contentType: ["image/png"] },
    "name that is no text": { ...IMAGE, name: {} }, "width that is no number": { ...IMAGE, width: {} }, "time that is no number": { ...IMAGE, createdAt: "today" },
    "size zero": { ...IMAGE, size: 0 }, "size not a number": { ...IMAGE, size: "many" }, "size too large": { ...IMAGE, size: 1_200_001 },
  };
  for (const [label, photo] of Object.entries(cases)) await refused(forge([DAY, AUDIO, photo]), /Invalid media record/, label);
  await refused(forge([DAY, AUDIO, { ...IMAGE, size: IMAGE.content.length + 1 }]), /Invalid media record/, "longer than the file");
  await refused(forge([DAY, AUDIO, { ...IMAGE, size: IMAGE.content.length - 1 }]), /Unexpected media backup content/, "shorter than the file");
  await refused(forge([DAY, AUDIO], 2, m => m, 1), /Unexpected media backup content/, "extra bytes");
  await refused(forge([DAY], 3), /Unsupported media backup/, "version 3");
  await refused(forge([DAY], "2"), /Unsupported media backup/, "version as text");
  const data = new Uint8Array(await forge([DAY, AUDIO, IMAGE]).arrayBuffer());
  await assert.rejects(api.parseBundlePreview(source(data.subarray(0, -1)), data.length), /Unexpected media backup content/, "cut off");
});

test("version 1 files stay readable: odd day photos as before, and opening-quote media from the old phone app", async () => {
  const oddDay = { ...DAY, date: "someday", contentType: "text/plain" };
  assert.equal((await api.parseBundle(forge([oddDay], 1))).entries.length, 1);
  const old = await api.parseBundle(forge([oddDay, IMAGE, { ...AUDIO, contentType: "audio/ogg" }], 1));
  assert.deepEqual(Array.from(old.entries, entry => api.isSplashEntry(entry.photo)), [false, true, true]);
  await refused(forge([DAY, { ...AUDIO, contentType: "video/mp4" }], 1), /Invalid media record/, "wrong type");
  await refused(forge([IMAGE, { ...IMAGE, id: "again" }], 1), /Invalid media record/, "same id twice");
  await refused(forge([DAY, { ...IMAGE, name: {} }], 1), /Invalid media record/, "name that is no text");
  assert.equal((await api.parseBundle(forge([{ ...IMAGE, name: null, width: null, height: null, createdAt: null }], 1))).entries.length, 1);
});

test("an export that could not be read back fails before anything is written", async () => {
  const cases = {
    "sign-in page instead of music": [[AUDIO], { "aud-1": "text/html" }], "music where a day photo belongs": [[DAY, AUDIO], { p1: "audio/mpeg" }],
    "picture where music belongs": [[AUDIO], { "aud-1": "image/png" }], "wrong type on record": [[{ ...AUDIO, contentType: "application/pdf" }], { "aud-1": "audio/mpeg" }],
    "same id twice": [[IMAGE, { ...IMAGE, id: "again" }], {}], "empty file": [[{ ...AUDIO, content: new Uint8Array(0) }], {}],
    "too large": [[{ ...AUDIO, content: bytes(1_200_001, 4) }], {}],
  };
  for (const [label, [photos, types]] of Object.entries(cases)) {
    let written = 0;
    const list = photos.map(({ content, ...photo }) => ({ ...photo, url: photo.id }));
    await assert.rejects(api.writeBundle({ write: async () => { written++; } }, backup, list, async id => {
      const photo = photos.find(item => item.id === id);
      return new Response(new Blob([photo.content], { type: types[id] ?? photo.contentType }));
    }), /Invalid media record|Unable to read photo/, label);
    assert.equal(written, 0, label);
  }
});
