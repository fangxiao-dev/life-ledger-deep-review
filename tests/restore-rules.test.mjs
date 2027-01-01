// What the records and the small settings become after a restore, its undo and "Restore earlier records"
// (core/restore.js). One table per kind of data; the steps around it are tested in the browser. Everything is fictional.
import test from "node:test";
import assert from "node:assert/strict";
import { importedPayload } from "../core/backup.js";
import { draftStorage, earlierRecords, readUndoCopy, restoredRecords, undoneRecords } from "../core/restore.js";
import { RESTORE_SAFETY_VERSION } from "../core/preferences.js";
import { decodeSyncConflictRecord } from "../core/sync.js";
import { snapshot, stamp, timeOf } from "../core/times.js";
import { devices } from "./helpers/partial-ledger.mjs";

const plain = value => JSON.parse(JSON.stringify(value));
const RECORD = "life-ledger-v1", NAME = "life-ledger-device-profile", CITY = "life-ledger-weather-city";
const OLD = { habits: [{ id: "old", versions: [] }], logs: { "2026-09-01": { note: "old" } }, meta: { updatedAt: 5, starterPackVersion: 2 } };
const NEW = { habits: [{ id: "new", versions: [] }], logs: { "2026-10-01": { note: "new" } } };
const city = name => JSON.stringify({ name, latitude: 1, longitude: 2 });
const person = (name, updatedAt) => ({ name, avatar: "", updatedAt, frame: { x: 50, y: 50, zoom: 1 } });

// A device: its settings, its records and the undo copy, with the three operations as the app runs them.
function device(records, settings = {}, options = {}) {
  const values = new Map(Object.entries(settings));
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: key => { values.delete(key); },
  };
  const d = { records, undo: undefined, archive: [], settings: () => Object.fromEntries(values), storage, now: 1000,
    set: (key, value) => values.set(key, value),
    name: () => options.cloud ? d.records.profile?.name : values.has(NAME) ? JSON.parse(values.get(NAME)).name : undefined };
  const place = () => ({ current: d.records, storage, now: d.now, ...options });
  d.restore = (raw, more) => {
    const before = plain(d.records);
    const next = restoredRecords({ ...place(), picked: importedPayload(raw), lang: "en", blank: { habits: [], logs: {} }, ...more });
    assert.deepEqual(plain(d.records), before, "the current records are not touched while the new ones are built");
    [d.records, d.undo] = [plain(next.records), JSON.stringify(next.undoCopy)];
    next.settings.write();
  };
  d.undoRestore = () => {
    const next = undoneRecords({ ...place(), copy: readUndoCopy(d.undo), archive: d.archive });
    [d.records, d.archive, d.undo] = [plain(next.records), plain(next.archive), undefined];
    next.settings.write();
  };
  d.earlier = keys => {
    const next = earlierRecords({ ...place(), keys, recordKey: RECORD });
    if (!next) return false;
    [d.records, d.undo] = [plain(next.records), JSON.stringify(next.undoCopy)];
    next.settings.write();
    return true;
  };
  return d;
}
const file = (values, more = {}) => ({ format: "life-ledger-backup", schemaVersion: 4, scope: "all", data: NEW, ...(values && { preferences: { version: 1, values } }), ...more });
const ids = d => d.records.habits.map(habit => habit.id);
const cloud = { cloud: true };

test("a complete restore takes the file's records and settings, and its undo brings everything back", () => {
  const before = { "life-ledger-theme": "light", "life-ledger-font": "rounded", "life-ledger-cloud-token": "SECRET-token" };
  const d = device(OLD, before);
  d.restore(file({ language: "de", languageExplicit: true, theme: "dark", reminder: { enabled: true, time: "08:30" } }));
  assert.deepEqual([ids(d), d.records.logs], [["new"], NEW.logs]);
  // Settings the file leaves out are cleared; what a backup does not know stays. No permission here: the reminder is off.
  assert.deepEqual(d.settings(), {
    "life-ledger-theme": "dark", "life-ledger-language": "de", "life-ledger-language-preference-set": "true",
    "life-ledger-reminder": JSON.stringify({ enabled: false, time: "08:30" }), "life-ledger-cloud-token": "SECRET-token",
  });
  const copy = JSON.parse(d.undo);
  assert.deepEqual([copy.version, copy.savedAt, copy.state, copy.preferences], [1, 1000, OLD, { version: 1, values: { theme: "light", font: "rounded" } }]);
  d.undoRestore();
  assert.deepEqual([ids(d), d.records.logs, d.settings()], [["old"], OLD.logs, before]);
});

test("a file with no settings part, of a part of the time or of an early version leaves the settings alone", () => {
  const settings = { "life-ledger-theme": "light", [CITY]: city("Bremen") }, values = { theme: "dark" };
  for (const raw of [file(), file(values, { scope: "month" }), file(values, { schemaVersion: 1 }), file(values, { schemaVersion: 2 }), { ...NEW, preferences: { version: 1, values } }]) {
    const d = device({ ...OLD, prefs: { [CITY]: city("Bremen") } }, settings, cloud);
    d.restore(raw);
    assert.deepEqual([d.settings(), d.records.prefs], [settings, { [CITY]: city("Bremen") }]);
  }
  const cleared = device(OLD, settings);
  cleared.restore(file({}));
  assert.deepEqual(cleared.settings(), {});
});

test("restoring a day, week or month merges it into the records", () => {
  const d = device({ ...OLD, profile: person("Example", 3) }, {}, cloud);
  d.restore(file(null, { scope: "month" }));
  assert.deepEqual([ids(d).sort(), d.records.logs, d.records.profile.name], [["new", "old"], { ...OLD.logs, ...NEW.logs }, "Example"]);
});

test("undo after a restore that added goals and reviews returns the records as they were", () => {
  const texts = text => ({ reviews: { 2026: text }, weeklyOutputs: { "2026-W40": text }, weeklyGoals: { "2026-W40": [text] }, longTermGoals: [{ id: text }] });
  const d = device({ ...OLD, ...texts("Here") });
  d.restore(file(null, { scope: "month", data: { ...NEW, ...texts("File") } }));
  assert.deepEqual([d.records.reviews, d.records.weeklyOutputs, d.records.weeklyGoals, d.records.longTermGoals], [{ 2026: "Here\n\nFile" }, { "2026-W40": "Here\n\nFile" }, { "2026-W40": ["Here", "File"] }, [{ id: "Here" }, { id: "File" }]]);
  d.undoRestore();
  assert.deepEqual([d.records.reviews, d.records.weeklyOutputs, d.records.weeklyGoals, d.records.longTermGoals], Object.values(texts("Here")));
});

test("plans and ledger: from the file, else the current ones, never those of the sample", () => {
  const planning = { phases: [], currentPhaseId: "", note: "here", updatedAt: 12 }, ledger = { transactions: [{ id: "mine" }] };
  const inFile = { planning: { ...planning, note: "file" }, ledger: { transactions: [] } };
  const d = () => device({ ...OLD, planning, ledger, meta: { ...OLD.meta, demo: { active: true } } });
  const kept = d(), replaced = d(), sample = d();
  kept.restore(file());
  assert.deepEqual([kept.records.planning, kept.records.ledger], [planning, ledger]);
  replaced.restore(file(null, { data: { ...NEW, ...inFile } }));
  assert.deepEqual([replaced.records.planning, replaced.records.ledger], [inFile.planning, inFile.ledger]);
  sample.restore(file(), { sampleShown: true, sampleEnds: true });
  assert.deepEqual([sample.records.planning, sample.records.ledger], [undefined, undefined]);
  sample.undoRestore();
  assert.deepEqual([sample.records.planning, sample.records.ledger], [planning, ledger]);
});

test("the mark that says the records are fictional", () => {
  const demo = { active: true, mark: "1" }, sample = { ...OLD, meta: { ...OLD.meta, demo } };
  const ended = device(sample), changed = device(sample);
  ended.restore(file(null, { scope: "day" }), { sampleShown: true, sampleEnds: true });
  assert.deepEqual([ended.records.meta.demo, ids(ended)], [undefined, ["new"]], "an unchanged sample is replaced");
  ended.undoRestore();
  assert.deepEqual([ended.records.meta.demo, ids(ended)], [demo, ["old"]], "undo brings it back as fictional");
  changed.restore(file(null, { scope: "day" }), { sampleShown: true });
  assert.deepEqual([changed.records.meta.demo, ids(changed).sort()], [demo, ["new", "old"]], "merged into: still partly fictional");
});

test("every way back counts as a change of now, and keeps the version of the starter habits", () => {
  const d = device(OLD);
  d.restore(file());
  assert.deepEqual(d.records.meta, { updatedAt: 1000, starterPackVersion: 2 });
  d.now = 2000;
  d.undoRestore();
  assert.deepEqual(d.records.meta, { updatedAt: 2000, starterPackVersion: 2 });
});

test("synced editions: the photo walls stay on every device", () => {
  const wallMedia = { wall2: [{ id: "11111111-1111-4111-8111-111111111111", x: 30, y: 60 }] };
  const synced = device({ ...OLD, wallMedia }, {}, cloud), local = device({ ...OLD, wallMedia });
  synced.restore(file());
  assert.deepEqual(synced.records.wallMedia, wallMedia);
  synced.undoRestore();
  assert.deepEqual(synced.records.wallMedia, wallMedia);
  local.restore(file());
  assert.equal(local.records.wallMedia, undefined, "the local edition has no such list");
});

test("synced editions: the shared choices of the file go into the records, so the next pull keeps them", () => {
  const d = device({ ...OLD, prefs: { [CITY]: city("Bremen") } }, { [CITY]: city("Bremen") }, cloud);
  const { name, latitude, longitude } = JSON.parse(city("Lisbon"));
  d.restore(file({ weatherCity: { name, latitude, longitude } }));
  assert.deepEqual([JSON.parse(d.records.prefs[CITY]).name, JSON.parse(d.settings()[CITY]).name], ["Lisbon", "Lisbon"]);
  d.undoRestore();
  assert.deepEqual([JSON.parse(d.records.prefs[CITY]).name, JSON.parse(d.settings()[CITY]).name], ["Bremen", "Bremen"]);
});

for (const [edition, options] of [["local", {}], ["synced", cloud]]) {
  const named = (name, updatedAt = 3) => device({ ...OLD, ...(options.cloud && name && { profile: person(name, updatedAt) }) }, name ? { [NAME]: JSON.stringify(person(name, updatedAt)) } : {}, options);
  const rename = (d, name, at) => { d.set(NAME, JSON.stringify(person(name, at))); if (options.cloud) d.records.profile = person(name, at); };
  const withName = file({ deviceProfile: { name: "From the file", avatar: "" } });

  test(`${edition} edition: name and photo`, () => {
    const d = named("Before");
    d.restore(file({ theme: "dark" }));
    assert.equal(d.name(), "Before", "a file without a name keeps the current one");
    d.undo = undefined;
    d.restore(withName);
    assert.equal(d.name(), "From the file");
    assert.equal(JSON.parse(d.settings()[NAME]).updatedAt, 1000, "it wins over older names on other devices");
    d.now = 2000;
    d.undoRestore();
    assert.deepEqual([d.name(), JSON.parse(d.settings()[NAME]).updatedAt], ["Before", 2000], "undo: back, and again the newest");

    const changed = named("Before");
    changed.restore(withName);
    rename(changed, "Changed afterwards", 1500);
    changed.now = 2000;
    changed.undoRestore();
    assert.equal(changed.name(), "Changed afterwards", "a name changed after the restore stays");
    if (options.cloud) assert.equal(changed.records.profile.updatedAt, 1500);

    const none = named();
    none.restore(withName);
    none.now = 2000;
    none.undoRestore();
    assert.equal(none.name(), "", "there was none: an empty one, so that no other copy brings the restored name back");
    assert.equal(JSON.parse(none.settings()[NAME]).updatedAt, 2000);

    const never = named();
    never.restore(file({}));
    never.undoRestore();
    assert.equal(never.name(), undefined);
  });
}

test("synced edition: an older name on this device never replaces the synced one", () => {
  const d = device({ ...OLD, profile: person("Synced", 9) }, { [NAME]: JSON.stringify(person("Old here", 1)) }, cloud);
  d.restore(file({}));
  assert.equal(d.name(), "Synced");
  d.undoRestore();
  assert.equal(d.name(), "Synced");
});

test("undo from the bare copies of early versions: records only, name and settings stay", () => {
  for (const bare of [OLD, { ...OLD, preferences: { version: 1, values: { theme: "light" } } }]) {
    const settings = { "life-ledger-theme": "dark", [NAME]: JSON.stringify(person("Example", 9)) };
    const d = device({ ...NEW, meta: OLD.meta }, settings);
    d.undo = JSON.stringify(bare);
    d.undoRestore();
    assert.deepEqual([ids(d), d.settings()], [["old"], settings]);
  }
});

test("an unusable undo copy is refused", () => {
  for (const text of ["{broken", "null", "[]", null,
    JSON.stringify({ version: 1, savedAt: 1 }),
    JSON.stringify({ version: 1, savedAt: 1, state: { habits: "x", logs: {} } })]) assert.throws(() => readUndoCopy(text), text);
});

const unreadSettings = [
  { version: 1, preferences: { version: 1, values: { theme: "neon" } } },
  { version: 2, preferences: { version: 1, values: {} } },
];

test("settings of an undo copy that cannot be read are dropped, the records stay", () => {
  for (const more of unreadSettings) {
    const copy = readUndoCopy(JSON.stringify({ savedAt: 1, state: OLD, ...more }));
    assert.deepEqual([copy.preferences, copy.savedAt, copy.data.logs], [undefined, 1, OLD.logs]);
  }
});

for (const [edition, options] of [["local", {}], ["synced", cloud]]) test(`${edition} edition: undo without readable settings keeps a sensible name and photo`, () => {
  const now = { "life-ledger-theme": "dark", [NAME]: JSON.stringify(person("Restored", 1000)) };
  const undo = (before, current = person("Restored", 1000)) => {
    const d = device({ ...NEW, meta: OLD.meta, ...(options.cloud && { profile: current }) }, { ...now, [NAME]: JSON.stringify(current) }, options);
    d.now = 2000;
    d.undo = JSON.stringify({ savedAt: 1000, state: { ...OLD, ...(before && { profile: before }) }, ...unreadSettings[0] });
    d.undoRestore();
    assert.deepEqual([ids(d), d.settings()["life-ledger-theme"]], [["old"], "dark"]);
    return [d.name(), JSON.parse(d.settings()[NAME]).name];
  };
  // Only the synced edition keeps the name in the records too, so only it can bring the earlier one back.
  const back = options.cloud ? "Before" : "Restored";
  assert.deepEqual(undo(person("Before", 3)), [back, back]);
  assert.deepEqual(undo(), ["Restored", "Restored"], "no earlier name is known: this one stays");
  assert.deepEqual(undo(person("Before", 3), person("Changed afterwards", 1500)), ["Changed afterwards", "Changed afterwards"]);
});

test("what undo replaces is kept among the five newest", () => {
  const d = device({ ...NEW, meta: OLD.meta });
  d.archive = Array.from({ length: 5 }, (_, i) => ({ state: OLD, savedAt: i }));
  d.undo = JSON.stringify(OLD);
  d.undoRestore();
  assert.deepEqual(d.archive.map(entry => entry.savedAt), [1, 2, 3, 4, 1000]);
  assert.deepEqual(d.archive[4].state.habits, NEW.habits);
});

test("earlier records: only the records and known settings come back, and undo returns to now", () => {
  const keys = {
    [RECORD]: JSON.stringify(OLD), "life-ledger-calendar-view": "heatmap", [CITY]: city("Bremen"),
    "life-ledger-restore-safety-v1": "old undo copy", "life-ledger-sync-base-v1-local": "old sync base", "life-ledger-focus-active": "old timer",
  };
  const settings = { "life-ledger-theme": "dark", [CITY]: city("Lisbon"), "life-ledger-focus-active": "timer", [NAME]: JSON.stringify(person("Example", 9)) };
  const d = device({ ...NEW, meta: OLD.meta }, settings);
  assert.equal(d.earlier(keys), true);
  assert.deepEqual([ids(d), JSON.parse(d.settings()[CITY]).name], [["old"], "Bremen"]);
  for (const key of ["life-ledger-theme", "life-ledger-focus-active", NAME]) assert.equal(d.settings()[key], settings[key], key);
  assert.deepEqual(Object.keys(d.settings()).sort(), [...Object.keys(settings), "life-ledger-calendar-view"].sort(), "no undo copy and no sync note of that time");
  assert.deepEqual(JSON.parse(d.undo).state.habits, NEW.habits);
  d.undoRestore();
  assert.deepEqual([ids(d), JSON.parse(d.settings()[CITY]).name], [["new"], "Lisbon"]);
  for (const nothing of [{}, { [RECORD]: "{broken" }, { [RECORD]: '{"habits":1}' }]) assert.equal(device(OLD).earlier(nothing), false);
});

test("settings are only noted down until they are written, and can be put back", () => {
  const d = device(OLD, { a: "1", b: "2" }), draft = draftStorage(d.storage);
  draft.setItem("a", "3"); draft.removeItem("b"); draft.setItem("c", "4");
  assert.deepEqual([draft.getItem("a"), draft.getItem("b"), draft.getItem("c"), d.settings()], ["3", null, "4", { a: "1", b: "2" }]);
  draft.write();
  assert.deepEqual(d.settings(), { a: "3", c: "4" });
  draft.putBack();
  assert.deepEqual(d.settings(), { a: "1", b: "2" });
});

// The phone app's own settings: absent from a file means "says nothing", absent from an undo copy means "was not set".
const CARDS = "life-ledger-android-today-cards-v1", DISPLAY = "life-ledger-android-display-v1", SPLASH = "life-ledger-android-splash-v1";
const PHONE = {
  [CARDS]: "[]",
  [DISPLAY]: JSON.stringify({ fontScale: "large", reducedMotion: false }),
  [SPLASH]: JSON.stringify({ frequency: "off", musicEnabled: true, activeImageId: "mine", activeAudioId: "", lastShownDate: "2026-10-05" }),
};
const parsedPhone = settings => [CARDS, DISPLAY, SPLASH].map(key => settings[key] === undefined ? null : JSON.parse(settings[key]));

test("phone settings: a file without them, or with unreadable ones, leaves this device's values alone; undo keeps them too", () => {
  for (const values of [{ theme: "dark" }, { theme: "dark", androidTodayCards: "all", androidDisplay: 7, androidSplash: ["x"] }]) {
    const d = device(OLD, PHONE);
    d.restore(file(values));
    assert.deepEqual([d.settings()["life-ledger-theme"], parsedPhone(d.settings())], ["dark", parsedPhone(PHONE)]);
    d.undoRestore();
    assert.deepEqual(d.settings(), PHONE);
  }
});

test("phone settings in a file replace this device's, wrong parts fall back to the default, and the last shown date stays local", () => {
  const d = device(OLD, PHONE);
  d.restore(file({
    androidTodayCards: ["wall", "junk", "wall", "quote"], androidDisplay: { fontScale: "huge", reducedMotion: true },
    androidSplash: { frequency: "hourly", musicEnabled: "yes", activeImageId: "theirs", activeAudioId: 5, lastShownDate: "2020-01-01" },
  }));
  assert.deepEqual(parsedPhone(d.settings()), [
    ["wall", "quote"], { fontScale: "normal", reducedMotion: true },
    { frequency: "daily", musicEnabled: false, activeImageId: "theirs", activeAudioId: "", lastShownDate: "2026-10-05" },
  ]);
  d.undoRestore();
  assert.deepEqual(parsedPhone(d.settings()), parsedPhone(PHONE));
});

test("phone settings that were not set before a restore are removed again by undo", () => {
  const d = device(OLD);
  d.restore(file({ androidTodayCards: ["wall"], androidDisplay: { fontScale: "large" }, androidSplash: { frequency: "off" } }));
  assert.equal(JSON.parse(d.settings()[SPLASH]).lastShownDate, "");
  d.undoRestore();
  assert.deepEqual(d.settings(), {});
});

test("an undo copy from an older build never looked at phone settings, so undoing with it keeps them", () => {
  const d = device(NEW, { "life-ledger-theme": "dark", "life-ledger-font": "serif", ...PHONE });
  d.undo = JSON.stringify({ version: 1, savedAt: 1, state: OLD, preferences: { version: 1, values: { theme: "light" } } });
  d.undoRestore();
  assert.deepEqual(d.settings(), { "life-ledger-theme": "light", ...PHONE });
});

// When each record last changed (core/times.js), through the same three ways.
const D = "2026-09-01", NOTE = ["logs", "2026-09", "-01", "note"], MOOD = ["logs", "2026-09", "-01", "mood"];
const TICK = ["done", "walk", "2026-09", "-01"], RUN = ["habits", "run"], WALL = ["wallMedia"];
const habit = id => ({ id, name: id, versions: [] });
// `records` after a change the user made at minute `minute`.
const written = (records, minute, change) => {
  const out = plain(records), before = snapshot(out);
  change(out);
  stamp(out, before, minute);
  return out;
};
const day = (note, completed = []) => ({ completed, note, moodReason: "" });
// Records on a device: everything written at minute 100, and the habit "run" deleted at 110.
const timed = () => written(written({ habits: [], logs: {}, meta: {} }, 100, s => {
  s.habits = [habit("walk"), habit("run")];
  s.logs = { [D]: { ...day("same", ["walk"]), mood: "calm" }, "2026-09-02": day("untouched") };
  s.reviews = { 2026: "mine" };
  s.ledger = { accounts: [{ id: "a", name: "Cash" }], transactions: [] };
  s.wallMedia = { wall2: [{ id: "one", x: 1 }] };
}), 110, s => { s.habits = [habit("walk")]; });
// A file whose records say when they were written.
const timedFile = (data, minute, more) =>
  [file(null, { schemaVersion: 5, data: { ...data, times: written({ habits: [], logs: {} }, minute, s => Object.assign(s, plain(data))).times }, ...more })];

test("a complete restore keeps the times that fit, and its undo returns every time as it was", () => {
  const here = timed(), d = device(here);
  d.restore(...timedFile({ habits: [habit("walk")], logs: { [D]: day("same", ["walk"]) }, reviews: { 2026: "file" } }, 200));
  assert.equal(timeOf(d.records, NOTE), 200, "the same text was written later in the file");
  assert.equal(timeOf(d.records, TICK), 200);
  assert.equal(timeOf(d.records, RUN), 110, "deleted here, not in the file: it was deleted then");
  assert.equal(timeOf(d.records, MOOD), undefined, "gone with the restore, and never stamped with now");
  assert.equal(timeOf(d.records, ["ledger", "accounts", "a"]), 100, "stayed from this device");
  d.undoRestore();
  assert.deepEqual(d.records.times, here.times);
});

test("a deleted habit that a file brings back has no time from before", () => {
  for (const scope of ["all", "day"]) {
    const d = device(timed());
    d.restore(file(null, { scope, data: { habits: [habit("walk"), habit("run")], logs: {} } }));
    assert.deepEqual([ids(d), timeOf(d.records, RUN)], [["walk", "run"], undefined]);
  }
});

test("restoring a day: a joined note is unknown, the others keep theirs, and twice is the same as once", () => {
  const d = device(timed());
  const [raw] = timedFile({ habits: [], logs: { [D]: day("other"), "2026-09-03": day("new") } }, 200, { scope: "day" });
  d.restore(raw);
  assert.equal(d.records.logs[D].note, "same\n\nother");
  assert.deepEqual([NOTE, TICK, ["logs", "2026-09", "-02", "note"], ["logs", "2026-09", "-03", "note"], RUN].map(path => timeOf(d.records, path)),
    [undefined, 100, 100, 200, 110]);
  const once = plain(d.records);
  d.undo = undefined;
  d.restore(raw);
  assert.deepEqual(d.records, once);
});

test("synced editions: what stays from this device keeps this device's time, also through undo", () => {
  const here = timed(), d = device(here, {}, cloud);
  d.restore(file());
  assert.equal(timeOf(d.records, WALL), 100);
  d.records = written(d.records, 300, s => { s.wallMedia.wall2[0].x = 2; });
  d.undoRestore();
  assert.deepEqual([d.records.wallMedia.wall2[0].x, timeOf(d.records, WALL), timeOf(d.records, NOTE)], [2, 300, 100]);
  const sample = device(here, {}, cloud);
  sample.restore(file(null, { scope: "day" }), { sampleShown: true, sampleEnds: true });
  assert.equal(timeOf(sample.records, WALL), 100);
});

test("shared choices take the copy's time when they come from the copy, else this device's", () => {
  const before = written(OLD, 100, s => { s.prefs = { [CITY]: city("Bremen") }; });
  const time = d => timeOf(d.records, ["prefs"]);
  const fromCopy = device(before, before.prefs, cloud), stayed = device(before, before.prefs, cloud);
  fromCopy.restore(file({ weatherCity: JSON.parse(city("Lisbon")) }));
  assert.deepEqual(fromCopy.records.prefs, { [CITY]: city("Lisbon") });
  assert.equal(time(fromCopy), undefined);
  fromCopy.records = written(fromCopy.records, 300, s => { s.prefs = { [CITY]: city("Porto") }; });
  fromCopy.undoRestore();
  assert.equal(time(fromCopy), 100);
  stayed.restore(file());
  stayed.records = written(stayed.records, 300, s => { s.prefs = { [CITY]: city("Porto") }; });
  stayed.undo = JSON.stringify({ ...JSON.parse(stayed.undo), preferences: "unreadable" });
  stayed.undoRestore();
  assert.deepEqual([stayed.records.prefs, time(stayed)], [{ [CITY]: city("Porto") }, 300]);
});

test("undo copies of earlier versions still work, and their times are unknown", () => {
  assert.equal(RESTORE_SAFETY_VERSION, 1, "a higher number would make every copy on a device unreadable, and it is removed then");
  const state = '{"habits":[{"id":"walk","versions":[]}],"logs":{"2026-09-01":{"completed":["walk"],"note":"before"}},"meta":{"updatedAt":5}}';
  const copies = {
    "2.3.10": `{"version":1,"savedAt":500,"state":${state},"preferences":{"version":1,"values":{"theme":"dark"}}}`,
    "bare records": state,
    "without settings": `{"version":1,"state":${state}}`,
  };
  for (const [name, copy] of Object.entries(copies)) {
    const d = device(timed(), {}, cloud);
    d.undo = copy;
    d.undoRestore();
    assert.deepEqual([d.records.logs, timeOf(d.records, NOTE), timeOf(d.records, TICK)], [JSON.parse(state).logs, undefined, undefined], name);
  }
  const conflict = { version: 1, detectedAt: 5, provider: "cloudflare", baseRevision: 1, remoteRevision: 2,
    backup: { format: "life-ledger-backup", schemaVersion: 4, scope: "all", data: JSON.parse(state) } };
  const { backup } = decodeSyncConflictRecord(conflict, { backupFormat: "life-ledger-backup", backupSchemaVersion: 5 });
  const d = device(timed());
  d.restore(backup);
  assert.deepEqual([d.records.logs, timeOf(d.records, NOTE)], [JSON.parse(state).logs, undefined]);
});

test("broken times in an undo copy leave it usable", () => {
  for (const times of ["garbage", 7, null, [1], { logs: 7, done: null, habits: "x", wallMedia: {}, prefs: [] }]) {
    const d = device(OLD, {}, cloud);
    d.undo = JSON.stringify({ version: 1, savedAt: 500, state: { ...timed(), times }, preferences: { version: 1, values: {} } });
    d.undoRestore();
    assert.deepEqual([d.records.logs[D].note, timeOf(d.records, NOTE)], ["same", undefined], JSON.stringify(times));
    d.records = written(d.records, 300, s => { s.logs[D].note = "next"; });
    assert.equal(timeOf(d.records, NOTE), 300);
  }
});

test("times that cannot be worked out never stop a restore", t => {
  const warn = t.mock.method(console, "warn", () => {});
  // Only a file can put such an id into the records.
  const broken = timed();
  broken.ledger.accounts[0].id = { toString: 0 };
  for (const scope of ["all", "day"]) {
    const d = device(broken);
    d.restore(file(null, { scope }));
    assert.equal(d.records.logs["2026-10-01"].note, "new");
    d.undoRestore();
    assert.equal(d.records.logs[D].note, "same");
  }
  assert.ok(warn.mock.callCount() > 0);
});

test("the ledger: undo of a partial restore gives it back exactly, and a complete restore takes the file's", () => {
  const { before, mine, file: day } = devices();
  const d = device({ ...OLD, ledger: mine });
  d.restore(day);
  const byId = ledger => Object.fromEntries(ledger.transactions.map(tx => [tx.id, tx]));
  assert.deepEqual(byId(d.records.ledger), { ...byId(mine), lunch: byId(before).lunch });
  d.undoRestore();
  assert.equal(JSON.stringify(d.records.ledger), JSON.stringify(mine));
  d.restore(file(undefined, { data: { ...NEW, ledger: before } }));
  assert.equal(JSON.stringify(d.records.ledger), JSON.stringify(before));
});
