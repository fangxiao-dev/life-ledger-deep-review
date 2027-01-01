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
    "size zero": { ...IMAGE, size: 0 }, "size not a number": { ...IMAGE, size: "many" }, "size too large": { ...IMAGE, size: 50 * 1024 * 1024 + 1 }, "size as text": { ...IMAGE, size: "70000" },
  };
  for (const [label, photo] of Object.entries(cases)) await refused(forge([DAY, AUDIO, photo]), /Invalid media record/, label);
  await refused(forge([DAY, AUDIO, { ...IMAGE, size: IMAGE.content.length + 1 }]), /Invalid media record/, "longer than the file");
  await refused(forge([DAY, AUDIO, { ...IMAGE, size: IMAGE.content.length - 1 }]), /Unexpected media backup content/, "shorter than the file");
  await refused(forge([DAY, AUDIO], 2, m => m, 1), /Unexpected media backup content/, "extra bytes");
  await refused(forge([DAY], 3), /unsupported-media-version/, "version 3");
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
    "day photo too large": [[{ ...DAY, content: bytes(1_200_001, 4) }], {}], "empty day photo": [[{ ...DAY, content: new Uint8Array(0) }], {}],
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

const MIB = 1024 * 1024;
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const WALL = { id: uuid(1), date: "__wall__", wall: "wall2", name: `Beispiel Seeufer äöü 示例湖边 ${"long-name-".repeat(18)}.mp4`, x: 0, y: 100, contentType: "video/mp4", width: 0, height: 0, createdAt: 11, content: bytes(2000, 5) };
const SHOT = { id: uuid(2), date: "__insight__", contentType: "image/webp", width: 20, height: 10, createdAt: 13, content: bytes(900, 6) };
// An entry the writer reads itself, counting how often.
const lazy = ({ content, ...photo }, reads = []) => ({ ...photo, size: content.length, read: async () => { reads.push(photo.id); return new Blob([content]); } });
const collect = async write => { const parts = []; await write({ write: async part => parts.push(part) }); return new Blob(parts); };
const plain = value => JSON.parse(JSON.stringify(value));

test("every kind round-trips field by field, through both writers, each entry read once", async () => {
  const photos = [DAY, IMAGE, AUDIO, WALL, SHOT, { ...WALL, wall: "wall3" }];
  const expected = photos.map(({ content, ...photo }) => ({ ...photo, backupId: photo.backupId || photo.id, size: content.length }));
  for (const write of [entries => api.createBundle(backup, entries), entries => collect(sink => api.writeBundle(sink, backup, entries))]) {
    const reads = [], bundle = await write(photos.map(photo => lazy(photo, reads)));
    assert.deepEqual(reads, photos.map(photo => photo.id));
    const data = new Uint8Array(await bundle.arrayBuffer()), parsed = await api.parseBundle(bundle);
    assert.equal(parsed.manifest.version, 2);
    assert.equal("missing" in parsed.manifest, false);
    assert.deepEqual(plain(parsed.manifest.photos), expected);
    const stream = await api.parseBundleStream(source(data), data.length);
    for (const [i, photo] of photos.entries()) {
      assert.equal(await hash(parsed.entries[i].blob), await hash(photo.content), photo.date);
      assert.equal(await hash(await stream.entries[i].readBlob()), await hash(photo.content), `${photo.date}: stream`);
    }
  }
});

test("each reason for version 2 is enough on its own", async () => {
  const version = async (data, photos, missing) => (await api.parseBundle(await api.createBundle(data, photos, undefined, missing))).manifest;
  assert.equal((await version(backup, [])).version, 1);
  assert.equal((await version(backup, [lazy(DAY)], { day: 0, wall: 0 })).version, 1);
  for (const photo of [IMAGE, AUDIO, WALL, SHOT]) assert.equal((await version(backup, [lazy(photo)])).version, 2, photo.date);
  for (const kind of ["day", "wall", "insight", "splash"]) {
    const manifest = await version(backup, [lazy(DAY)], { [kind]: 2 });
    assert.equal(manifest.version, 2, kind);
    assert.deepEqual(plain(manifest.missing), { [kind]: 2 });
  }
  assert.equal((await version({ ...backup, note: "x".repeat(10 * MIB) }, [])).version, 2);
});

test("bad wall, insight and manifest data refuse the whole file", async () => {
  const cases = {
    "unknown wall": { ...WALL, wall: "wall4" }, "no focus": without(WALL, "x"), "focus outside": { ...WALL, y: 101 }, "focus as text": { ...WALL, x: "5" },
    "wall that is audio": { ...WALL, contentType: "audio/mpeg" }, "insight that is a video": { ...SHOT, contentType: "video/mp4" },
    "wall id": { ...WALL, id: "w1" }, "insight id": without(SHOT, "id"), "fraction": { ...SHOT, size: 1.5 },
  };
  for (const [label, photo] of Object.entries(cases)) await refused(forge([DAY, photo]), /Invalid media record/, label);
  const pairs = {
    "day twice": [DAY, { ...DAY, id: "p9" }], "twice on one wall": [WALL, { ...WALL, id: WALL.id.toUpperCase() }], "insight twice": [SHOT, SHOT],
    "one id, two sizes": [WALL, { ...WALL, wall: "wall", content: bytes(5, 1) }],
    "one id, two types": [{ ...WALL, contentType: "image/png", content: SHOT.content }, { ...SHOT, id: WALL.id }],
  };
  for (const [label, photos] of Object.entries(pairs)) await refused(forge(photos), /Invalid media record/, label);
  assert.equal((await api.parseBundle(forge([DAY, { ...DAY, date: "2026-08-13" }]))).entries.length, 2);
  for (const photo of [WALL, SHOT]) await refused(forge([photo], 1), /Invalid media record/, `${photo.date} in version 1`);
  for (const missing of [null, [], 2, { day: 0 }, { day: 1.5 }, { video: 1 }]) await refused(forge([DAY], 2, m => ({ ...m, missing })), /Invalid media manifest/, JSON.stringify(missing));
  await refused(forge([DAY], 1, m => ({ ...m, pad: "x".repeat(11 * MIB) })), /Invalid media manifest/, "11 MiB claiming version 1");
  const written = [];
  await assert.rejects(api.writeBundle({ write: async part => written.push(part) }, backup, [lazy({ ...WALL, x: undefined })]), /Invalid media record/);
  await assert.rejects(api.writeBundle({ write: async part => written.push(part) }, { ...backup, note: "x".repeat(64 * MIB) }, []), /Invalid media manifest/);
  assert.equal(written.length, 0);
  await assert.rejects(api.writeBundle({ write: async () => {} }, backup, [{ ...lazy(DAY), size: 299 }]), /Invalid media record/, "read size differs");
  await assert.rejects(api.createBundle(backup, [{ ...lazy(DAY), size: 299 }]), /Invalid media record/);
});

test("the manifest can be read without any entry's bytes", async () => {
  const bundle = await api.createBundle(backup, [lazy(WALL)]), data = new Uint8Array(await bundle.arrayBuffer());
  const header = data.subarray(0, data.length - WALL.content.length);
  assert.equal((await api.parseBundleManifest(source(header), data.length)).photos[0].wall, "wall2");
  await assert.rejects(api.parseBundleManifest(source(header), data.length - 1), /Invalid media record/);
});

test("a 49 MiB record with 3000 entries writes and reads", async () => {
  const big = { ...backup, note: "x".repeat(49 * MIB) };
  const photos = Array.from({ length: 3000 }, (_, i) => lazy({ id: uuid(i), date: "__insight__", contentType: "image/png", content: bytes(1, i) }));
  const parsed = await api.parseBundle(await api.createBundle(big, photos));
  assert.equal(parsed.entries.length, 3000);
  assert.equal(parsed.manifest.backup.note.length, 49 * MIB);
});

test("version 2 day photos are told apart by the id the restore uses", async () => {
  const bare = without(DAY, "backupId");
  await refused(forge([bare, bare]), /Invalid media record/, "same id, no backup id");
  await refused(forge([bare, { ...DAY, id: "other", backupId: DAY.id }]), /Invalid media record/, "backup id equal to another's id");
  await refused(forge([{ ...DAY, backupId: 7 }]), /Invalid media record/, "id that is no text");
});

test("version 2 day photos carry a picture type, an id and numbers", async () => {
  const cases = {
    "no type": without(DAY, "contentType"), "video": { ...DAY, contentType: "video/mp4" }, "no id": without(DAY, "id"), "blank id": { ...DAY, id: "" },
    "id of spaces": { ...DAY, id: "  " }, "backup id of spaces": { ...DAY, backupId: " " },
    "longer than octet-stream": { ...DAY, contentType: "application/octet-streamX" }, "no subtype": { ...DAY, contentType: "image/" },
    "two words": { ...DAY, contentType: "image/png text/html" },
    "width": { ...DAY, width: "8" }, "height": { ...DAY, height: {} }, "time": { ...DAY, createdAt: "today" },
  };
  for (const [label, photo] of Object.entries(cases)) await refused(forge([photo]), /Invalid media record/, label);
  assert.equal((await api.parseBundle(forge([{ ...DAY, contentType: "IMAGE/PNG" }, { ...DAY, backupId: "b", contentType: "application/octet-stream" }, { ...DAY, backupId: "c", contentType: "image/svg+xml; charset=utf-8" }]))).entries.length, 3);
  assert.equal((await api.parseBundle(forge([without(DAY, "id")], 1))).entries.length, 1);
});

test("an entry with read() must bring its type, in both writers", async () => {
  const entry = without(lazy(DAY), "contentType");
  await assert.rejects(api.createBundle(backup, [entry]), /Invalid media record/);
  await assert.rejects(collect(sink => api.writeBundle(sink, backup, [entry])), /Invalid media record/);
});

test("the writer takes only real dates and marks, and version 1 has no missing count", async () => {
  for (const date of ["someday", "__splash_video__", undefined]) await assert.rejects(api.createBundle(backup, [lazy({ ...DAY, date })]), /Invalid media record/, String(date));
  await refused(forge([DAY], 1, m => ({ ...m, missing: { day: 1 } })), /Invalid media manifest/, "missing in version 1");
});

test("stream entries are read in order, each once", async () => {
  const data = new Uint8Array(await forge([DAY, IMAGE]).arrayBuffer());
  const open = async () => (await api.parseBundleStream(source(data), data.length)).entries;
  let entries = await open();
  await assert.rejects(entries[1].readBlob(), /in order/);
  assert.equal(await hash(await entries[0].readBlob()), await hash(DAY.content));
  await assert.rejects(entries[0].readBlob(), /in order/);
  assert.equal(await hash(await entries[1].readBlob()), await hash(IMAGE.content));
  entries = await open();
  const first = entries[0].readBlob();
  await assert.rejects(entries[0].readBlob(), /in order/);
  await first;
});
