// The photo of the capture panel: the real session, rules, submit and memory over a fake library and storage, one case
// per branch of opening, submitting and giving up. In the browser: android-capture-photo.browser.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import "../core/ledger-core.js";
import { moodRules } from "../ui/android/capture/mood-draft.js";
import { createMoodPhoto } from "../ui/android/capture/mood-photo.js";
import { saveDay } from "../ui/android/capture/mood-submit.js";
import { createDraftSession } from "../ui/android/draft-session.js";
import { compress, library } from "./helpers/photo-library.mjs";

console.error = console.warn = () => {}; // each made-up failure is reported

const prefs = new Map();
globalThis.localStorage = { getItem: key => prefs.get(key) ?? null };
globalThis.LifeLedgerCore = { devicePrefs: { setPref: (key, value) => prefs.set(key, value) } };

const TODAY = "2026-12-31";
const OTHER = "2026-12-30";
const settle = () => new Promise(resolve => setImmediate(resolve));

// boot() again is an app that kept only the disk and the library.
function app(logs = {}) {
  const lib = library();
  const world = { lib, data: { logs: structuredClone(logs), habits: [] }, disk: undefined, writes: 0, refuse: false, meanwhile: null, timers: [], lookup: null };
  const submit = async (key, change) => {
    if (world.refuse) return { ok: false, error: new Error("disk") };
    world.meanwhile?.(world.data);
    const next = structuredClone(world.data);
    try { change(next); } catch (error) { return { ok: false, error }; }
    world.data = next;
    world.writes += 1;
    return { ok: true };
  };
  const store = {
    read: async () => structuredClone(world.disk),
    put: async (form, row) => { world.disk = structuredClone(row); return true; },
    remove: async () => { world.disk = undefined; return true; },
  };
  world.boot = () => {
    const slow = {
      ...lib.store,
      list: async (from, to) => { await world.lookup; return lib.store.list(from, to); },
      save: (...args) => { world.onSave?.(); return lib.store.save(...args); },
    };
    const photos = createMoodPhoto({ store: slow, compress });
    const keep = async row => { if (!session.getState().direct) await store.put("capture", row); };
    const rules = moodRules({ data: () => world.data, today: () => TODAY, photos, commit: row => saveDay({ submit, data: world.data, row, photos, keep }) });
    const session = createDraftSession({
      form: "capture", rules, store, on: { writeFailed: assert.fail, failed() {}, saved() {} },
      timers: { setTimeout: (run, ms) => world.timers.push({ run, ms }), clearTimeout: id => { if (id) world.timers[id - 1].run = () => {}; } },
    });
    Object.assign(world, { photos, session, rules });
  };
  world.open = async () => { world.session.open(); await settle(); return world.view(); };
  world.state = () => world.session.getState();
  world.view = () => world.rules.view(world.state().row);
  world.change = async patch => { world.session.change(patch); await settle(); };
  world.attach = async () => {
    const backupId = await world.photos.add("file");
    await world.change({ photo: { backupId, savedOn: "" } });
    return backupId;
  };
  world.close = () => world.session.close();
  world.submit = async () => { await world.session.save(); await settle(); };
  world.boot();
  return world;
}

test("opening: a photo the library has locks its day, shows the library's picture and keeps the unrecorded framing", async () => {
  const world = app();
  await world.open();
  const id = await world.attach();
  world.photos.frame(id, { x: 20 });
  await world.lib.store.save(TODAY, null, 1, 1, id); // stored, and killed or failed before the draft said so
  world.close();
  const view = await world.open();
  assert.deepEqual([view.dateLocked, world.disk.values.photo], [true, { backupId: id, savedOn: TODAY }]);
  assert.deepEqual([world.photos.picture(id).url, world.photos.picture(id).x, world.photos.has(id)], [`library:${id}`, 20, false]);
});

test("opening: a photo only memory has is shown as it was, and nothing is locked", async () => {
  const world = app();
  await world.open();
  const id = await world.attach();
  world.close();
  const view = await world.open();
  assert.deepEqual([view.photo, view.dateLocked, view.photoLost], [id, false, false]);
  assert.match(world.photos.picture(id).url, /^blob:/);
});

test("opening after a kill: a photo never stored is dropped and asked for again, until one is chosen", async () => {
  const world = app();
  await world.open();
  await world.attach();
  await world.change({ note: "条目" });
  world.boot();
  let view = await world.open();
  assert.deepEqual([view.photo, view.photoLost, view.note, world.disk.values], ["", true, "条目", { note: "条目" }]);
  await world.change({ note: "条目 2" });
  assert.equal(world.view().photoLost, true);
  await world.attach();
  assert.equal(world.view().photoLost, false);
  // The photo was all there was: still asked for, and no row is left behind.
  await world.change({ note: "" });
  world.boot();
  view = await world.open();
  assert.deepEqual([view.photoLost, world.state().restored, world.disk], [true, true, undefined]);
});

for (const [name, kill] of [["in memory still", false], ["after a kill", true]]) {
  test(`opening: a stored photo removed elsewhere goes without a word and unlocks (${name})`, async () => {
    const world = app();
    await world.open();
    await world.change({ note: "条目" });
    await world.attach();
    world.refuse = true;
    await world.submit();
    assert.equal(world.disk.values.photo.savedOn, TODAY);
    world.close();
    world.lib.rows = [];
    if (kill) world.boot();
    const view = await world.open();
    assert.deepEqual([view.photo, view.photoLost, view.dateLocked, world.disk.values], ["", false, false, { note: "条目" }]);
  });
}

test("opening: a stored photo removed elsewhere that was all of the draft leaves a fresh panel", async () => {
  const world = app();
  await world.open();
  const id = await world.attach();
  world.lib.rows.push({ id: "x", backupId: id, date: TODAY });
  world.close();
  await world.open(); // now the draft says it is stored
  world.close();
  world.lib.rows = [];
  await world.open();
  assert.deepEqual([world.state().restored, world.view().photo, world.disk], [false, "", undefined]);
});

test("opening: a look-up that fails is a draft not read, and it stays as it was", async () => {
  const world = app();
  await world.open();
  await world.attach();
  world.close();
  const stored = structuredClone(world.disk);
  world.lookup = Promise.reject(new Error("library"));
  world.lookup.catch(() => {});
  await world.open();
  assert.deepEqual([world.state().phase, world.disk], ["unread", stored]);
  world.lookup = null;
  world.session.retry();
  await settle();
  assert.equal(world.view().photo, stored.values.photo.backupId);
});

test("opening: a look-up that answers after it was given up does not touch the direct entry's photo", async () => {
  const world = app();
  await world.open();
  const old = await world.attach();
  world.close();
  let answer;
  world.lookup = new Promise(resolve => { answer = resolve; });
  world.session.open();
  await settle();
  world.timers.filter(timer => timer.ms === 5000).forEach(timer => timer.run());
  world.session.direct();
  world.lookup = null;
  const id = await world.attach();
  answer();
  await settle();
  assert.notEqual(id, old);
  assert.deepEqual([world.view().photo, world.photos.has(id), world.photos.has(old)], [id, true, true]);
});

test("submit: a text changed elsewhere is asked about before any photo is stored", async () => {
  const world = app();
  await world.open();
  await world.change({ note: "我的" });
  await world.attach();
  world.data.logs[TODAY] = { note: "别处" };
  await world.submit();
  assert.deepEqual([world.state().error, world.lib.rows, world.writes], ["changed", [], 0]);
});

for (const [code, fill] of [["PHOTO_LOCAL_FULL", lib => { lib.fail = "PHOTO_LOCAL_FULL"; }],
  ["PHOTO_DAY_LIMIT", lib => { lib.rows = [1, 2, 3].map(i => ({ id: `${i}`, backupId: `${i}`, date: TODAY })); }]]) {
  test(`submit: a photo refused (${code}) writes no record and keeps the draft, unlocked`, async () => {
    const world = app();
    await world.open();
    await world.change({ note: "条目" });
    await world.attach();
    fill(world.lib);
    await world.submit();
    assert.deepEqual([world.state().phase, world.state().error, world.photos.getState().error], ["editing", "photo", code]);
    assert.deepEqual([world.writes, world.view().dateLocked, world.disk.values.note], [0, false, "条目"]);
  });
}

test("submit: the photo stored and the record not: locked, and again adds the record only", async () => {
  const world = app();
  await world.open();
  await world.change({ note: "条目" });
  const id = await world.attach();
  world.refuse = true;
  await world.submit();
  assert.deepEqual([world.state().error, world.view().dateLocked, world.disk.values.photo], ["save", true, { backupId: id, savedOn: TODAY }]);
  await world.change({ date: OTHER });
  assert.equal(world.view().date, TODAY);
  world.refuse = false;
  await world.submit();
  assert.deepEqual([world.state().phase, world.lib.rows.length, world.writes, world.data.logs[TODAY].note, world.disk],
    ["closed", 1, 1, "条目", undefined]);
});

test("submit: a text written between the press and the write keeps the stored photo and asks", async () => {
  const world = app();
  await world.open();
  await world.change({ note: "我的" });
  await world.attach();
  world.meanwhile = data => { data.logs[TODAY] = { note: "别处" }; };
  await world.submit();
  assert.deepEqual([world.state().error, world.view().dateLocked, world.writes], ["changed", true, 0]);
  world.meanwhile = null;
  await world.change({ seen: world.view().conflict });
  await world.submit();
  assert.deepEqual([world.lib.rows.length, world.data.logs[TODAY].note], [1, "我的"]);
});

test("submit: the draft is on disk with its date before the photo goes to the day", async () => {
  const world = app();
  await world.open();
  const id = await world.attach();
  await world.change({ date: OTHER });
  world.disk = undefined; // as if the writes so far had failed
  let seen;
  world.onSave = () => { seen = structuredClone(world.disk); };
  await world.submit();
  assert.deepEqual([seen.date, seen.values.photo.backupId, world.lib.rows[0].date], [OTHER, id, OTHER]);
});

test("submit: a photo alone is stored with its framing and no record is written", async () => {
  const world = app();
  await world.open();
  const id = await world.attach();
  world.photos.frame(id, { x: 20, y: 30 });
  world.photos.frame(id, { fit: "contain" });
  await world.submit();
  assert.deepEqual([world.writes, world.data.logs, world.lib.rows.length, world.disk], [0, {}, 1, undefined]);
  assert.deepEqual(JSON.parse(prefs.get("life-ledger-photo-frames"))[id], { x: 20, y: 30, fit: "contain" });
});

test("the count is the draft's day, without this photo", async () => {
  const world = app();
  world.lib.rows = [["a", TODAY], ["b", TODAY], ["c", OTHER]].map(([backupId, date]) => ({ id: backupId, backupId, date }));
  await world.photos.load(TODAY);
  assert.deepEqual([world.photos.others(TODAY, "b"), world.photos.others(TODAY, ""), world.photos.others(OTHER, "")], [1, 2, 0]);
  await world.photos.load(OTHER);
  assert.equal(world.photos.others(OTHER, ""), 1);
});

test("compression: given up it adds nothing and is not busy; refused it can be tried again with the same file", async () => {
  let answer;
  const slow = createMoodPhoto({ store: library().store, compress: () => new Promise((resolve, reject) => { answer = { resolve, reject }; }) });
  const first = slow.add("file");
  assert.equal(slow.getState().adding, true);
  slow.cancel();
  assert.equal(slow.getState().adding, false);
  answer.resolve(await compress());
  assert.equal(await first, null);
  const second = slow.add("file");
  answer.reject(Object.assign(new Error("heic"), { code: "PHOTO_HEIC_UNSUPPORTED" }));
  assert.equal(await second, null);
  slow.dismiss();
  assert.deepEqual([slow.getState().error, slow.getState().file], ["PHOTO_HEIC_UNSUPPORTED", "file"]);
});

test("removal that fails leaves the photo and says so", async () => {
  const lib = library();
  const photos = createMoodPhoto({ store: { ...lib.store, remove: async () => { throw new Error("disk"); } }, compress });
  const id = await photos.add("file");
  await photos.save(TODAY, id);
  assert.equal(await photos.remove(id), false);
  assert.deepEqual([photos.getState().error, photos.getState().removing, photos.picture(id).id, lib.rows.length], ["removal", false, id, 1]);
});

test("removing the third photo of a day makes room for another at once", async () => {
  const lib = library();
  for (const id of ["a", "b"]) await lib.store.save(TODAY, null, 1, 1, id);
  const photos = createMoodPhoto({ store: lib.store, compress });
  const id = await photos.add(new File(["x"], "p.png", { type: "image/png" }));
  await photos.save(TODAY, id);
  await photos.load(TODAY);
  const late = photos.load(TODAY); // counted before the removal, answered after it
  assert.equal(await photos.remove(id), true);
  await late;
  assert.equal(photos.others(TODAY, ""), 2);
});
