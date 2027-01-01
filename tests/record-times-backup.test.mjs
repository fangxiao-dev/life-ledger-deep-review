// Backup files carry when each record was last changed: all times in a complete file, in a partial one only those
// that name something the file holds. Every test goes through the text of a real file.
import test from "node:test";
import assert from "node:assert/strict";
import "../core/ledger-core.js";
import { createBackup, importedPayload } from "../core/backup.js";
import { BACKUP_SCHEMA_VERSION, cloneData, seed } from "../core/config.js";
import { readUndoCopy, restoredRecords, undoneRecords } from "../core/restore.js";
import { snapshot, stamp, timeOf } from "../core/times.js";
import { importedPayload as importedBy2310 } from "./fixtures/backup-import-2.3.10.mjs";

const plain = value => JSON.parse(JSON.stringify(value));
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
const written = (records, minute, change) => {
  const state = plain(records), before = snapshot(state);
  change(state);
  stamp(state, before, minute);
  return state;
};
const exported = (state, scope = "all", options = {}) => JSON.parse(JSON.stringify(createBackup(scope, { state, storage, suffix: "", lang: "en", ...options }), null, 2));
const restore = (current, raw) => {
  const next = restoredRecords({ picked: importedPayload(raw), current, storage, lang: "en", blank: { habits: [], logs: {} } });
  return { records: plain(next.records), undo: JSON.stringify(next.undoCopy) };
};
const undo = (records, copy) => plain(undoneRecords({ copy: readUndoCopy(copy), current: records, storage }).records);
// Every name in `times`, down to each entry.
const names = (box, path = []) => Object.keys(box ?? {}).flatMap(key => box[key] !== null && typeof box[key] === "object"
  ? names(box[key], [...path, key]) : [[...path, key]]);
const listed = times => names(times).map(path => path.join(" ")).sort();

const habit = id => ({ id, name: id, versions: [] });
const day = (note, completed = []) => ({ completed, note, mood: "calm", moodReason: "sun" });
const empty = () => ({ ...cloneData(seed), habits: [], logs: {}, meta: {} });

// Every kind of record, written at minute 100 and partly deleted or cancelled at 110.
function everything() {
  const ledger = globalThis.LifeLedgerLedger.scopeLedgerForBackup({
    accounts: [{ id: "a", name: "Cash" }, { id: "b", name: "Bank", iban: "DE00 0000" }, { id: "c", name: "Old" }],
    categories: [], budgets: [], recurring: [], transactions: [], settings: {},
  }, undefined, { lang: "en" });
  const first = written({ ...empty(), ledger }, 100, s => {
    s.habits = [habit("walk"), habit("run")];
    for (const date of ["2026-08-01", "2026-09-01", "2026-09-02"]) {
      s.logs[date] = day(`note ${date}`, ["walk", "run"]);
      s.dailyGoals[date] = "goal";
    }
    for (const week of ["2026-W30", "2026-W36"]) {
      s.weeklyGoals[week] = [{ id: "one", text: "x" }, { id: "two", text: "y" }];
      s.weeklyOutputs[week] = "out";
      s.weeklyReviews[week] = "review";
    }
    Object.assign(s.reviews, { "2026-08": "august", "2026-09": "september", 2026: "year" });
    s.longTermGoals = [{ id: "kept", title: "Kept" }, { id: "gone", title: "Gone" }];
    s.focusSessions = [{ id: "kept", date: "2026-09-01" }, { id: "gone", date: "2026-09-01" }];
    s.planning = { note: "", currentPhaseId: "", phases: [{ id: "gone", name: "Spring", startDate: "2026-03-01", endDate: "2026-05-31", status: "active", focus: "", events: [] }] };
    s.focusSettings = { ...seed.focusSettings, goal: "deep" };
    s.quoteSettings = { mode: "auto", items: ["q"] };
    s.ledger.accounts.find(a => a.id === "a").name = "Wallet";
    s.ledger.accounts.find(a => a.id === "b").name = "Savings";
    const category = s.ledger.categories.find(c => c.kind === "expense");
    category.name = "Renamed";
    s.ledger = globalThis.LifeLedgerLedger.upsertCategoryBudget(s.ledger, { month: "2026-09", categoryId: category.id, limitMinor: 100 }).ledger;
    s.ledger = globalThis.LifeLedgerLedger.upsertRecurringTemplate(s.ledger, { id: "rent", name: "Rent", categoryId: category.id, accountId: "a", amountMinor: 100 }).ledger;
    s.ledger.transactions = [{ id: "t", date: "2026-09-01", amountMinor: -1, accountId: "a", categoryId: category.id }];
    s.ledger.settings.ownerNames = ["Alex Example"];
  });
  return written(first, 110, s => {
    s.habits = [habit("walk")];
    for (const date of ["2026-08-01", "2026-09-01", "2026-09-02"]) s.logs[date].completed = date === "2026-09-01" ? ["walk"] : [];
    s.logs["2026-09-02"].note = "";
    s.weeklyGoals["2026-W36"].pop();
    s.longTermGoals.pop();
    s.focusSessions.pop();
    s.planning.phases = [];
    s.ledger.accounts = s.ledger.accounts.filter(a => a.id !== "c");
    s.ledger.transactions = [];
  });
}

test("a complete file returns every time, one by one, also of deleted records and cancelled check-ins", () => {
  const here = everything(), raw = exported(here);
  assert.deepEqual([raw.schemaVersion, BACKUP_SCHEMA_VERSION], [5, 5]);
  const { records } = restore(empty(), raw);
  const all = names(here.times);
  for (const part of ["logs", "done", "habits", "weeklyGoals", "dailyGoals", "weeklyOutputs", "weeklyReviews", "reviews", "longTermGoals", "focusSessions", "planning", "ledger", "focusSettings", "quoteSettings"])
    assert.ok(all.some(path => path[0] === part), `no ${part} to compare`);
  for (const path of [["habits", "run"], ["done", "walk", "2026-09", "-02"], ["logs", "2026-09", "-02", "note"], ["ledger", "accounts", "c"], ["ledger", "transactions", "t"]])
    assert.equal(timeOf(here, path), 110, path.join(" "));
  for (const path of all) {
    assert.ok(timeOf(here, path), path.join(" "));
    assert.equal(timeOf(records, path), timeOf(here, path), path.join(" "));
  }
});

test("the same text written later in the file: its time after the restore, exactly the old one after undo", () => {
  const here = written(empty(), 100, s => { s.habits = [habit("walk")]; s.logs["2026-09-01"] = day("same", ["walk"]); });
  const there = written(empty(), 200, s => Object.assign(s, { habits: plain(here.habits), logs: plain(here.logs) }));
  const note = ["logs", "2026-09", "-01", "note"], tick = ["done", "walk", "2026-09", "-01"];
  for (const scope of ["all", "day"]) {
    const raw = exported(there, scope, { date: "2026-09-01" });
    const first = restore(here, raw);
    assert.deepEqual([timeOf(first.records, note), timeOf(first.records, tick)], [200, 200], scope);
    const again = restore(first.records, raw).records;
    assert.deepEqual({ ...again, meta: 0 }, { ...first.records, meta: 0 }, "twice is the same as once");
    assert.deepEqual(undo(first.records, first.undo).times, here.times, scope);
  }
});

test("a month, week or day file names only what is in it", () => {
  const here = everything();
  const ledgerNames = times => listed(times?.ledger);
  const day1 = ["moodReason", "mood", "note"].map(field => `logs 2026-09 -01 ${field}`);
  const week = ["weeklyGoals 2026-W36 one", "weeklyOutputs 2026-W36", "weeklyReviews 2026-W36"];
  const expected = {
    month: [...day1, ...week, "logs 2026-09 -02 mood", "logs 2026-09 -02 moodReason", "done walk 2026-09 -01", "done walk 2026-09 -02",
      "habits walk", "dailyGoals 2026-09-01", "dailyGoals 2026-09-02", "reviews 2026", "reviews 2026-09"],
    // The week of 31 August: it holds both September days; monthly and yearly texts of those months travel with it.
    week: [...day1, ...week, "logs 2026-09 -02 mood", "logs 2026-09 -02 moodReason", "done walk 2026-09 -01", "done walk 2026-09 -02",
      "habits walk", "dailyGoals 2026-09-01", "dailyGoals 2026-09-02", "reviews 2026", "reviews 2026-08", "reviews 2026-09"],
    day: [...day1, ...week, "done walk 2026-09 -01", "habits walk", "dailyGoals 2026-09-01", "reviews 2026", "reviews 2026-09"],
  };
  for (const [scope, list] of Object.entries(expected)) {
    const raw = exported(here, scope, { month: "2026-09", date: "2026-09-01" }), times = raw.data.times;
    const outside = { ...times };
    delete outside.ledger;
    assert.deepEqual(listed(outside), [...list].sort(), scope);
    // The ledger: only records of the file, no deleted one, no settings, and nothing fingerprinted over a removed IBAN.
    const renamed = raw.data.ledger.categories.find(c => c.name === "Renamed").id;
    assert.deepEqual(ledgerNames(times), ["accounts a", `budgets 2026-09/${renamed}`, `categories ${renamed}`, "recurring rent"], scope);
    assert.ok(!JSON.stringify(raw).includes("\"run\":{") && !JSON.stringify(times).includes("Alex"));
    for (const path of names(times)) assert.equal(timeOf({ ...raw.data }, path), timeOf(here, path), `${scope} ${path.join(" ")}`);
  }
});

test("no times key where there are none, and never the ledger settings in a partial file", () => {
  assert.equal("times" in exported(empty()).data, false);
  const old = { ...empty(), logs: { "2026-09-01": day("x") } };
  assert.equal("times" in exported(written(old, 100, s => { s.logs["2026-08-01"] = day("y"); }), "day", { date: "2026-09-01" }).data, false);
  // Settings without anything to remove still fit what the partial file holds, and are left out all the same.
  const ledger = globalThis.LifeLedgerLedger.scopeLedgerForBackup({ accounts: [], transactions: [], settings: {} }, undefined, { lang: "en" });
  const changed = written({ ...empty(), ledger }, 100, s => { s.ledger.settings.defaultCurrency = "CHF"; });
  assert.ok(exported(changed).data.times.ledger.settings);
  assert.equal("times" in exported(changed, "day", { date: "2026-09-01" }).data, false);
});

const NOTE = ["logs", "2026-09", "-01", "note"], TICK = ["done", "walk", "2026-09", "-01"];
const small = () => written(empty(), 100, s => { s.habits = [habit("walk")]; s.logs["2026-09-01"] = day("x", ["walk"]); });

test("files of versions 1 to 4 and the bare form import with their times unknown, or kept when they have some", () => {
  const file = exported(small()), { times, ...data } = file.data;
  for (const raw of [...[1, 2, 3, 4].map(schemaVersion => ({ ...file, schemaVersion, data })), { habits: data.habits, logs: data.logs }]) {
    const { records } = restore(empty(), raw);
    assert.deepEqual([records.logs["2026-09-01"].note, timeOf(records, NOTE), timeOf(records, TICK)], ["x", undefined, undefined]);
  }
  for (const raw of [{ ...file, schemaVersion: 4 }, file.data]) assert.deepEqual(importedPayload(raw).data.times, times);
});

test("broken times never refuse a file and never read as a time", () => {
  const file = exported(small());
  const bad = ["123abc.", "600", -5.5, 0, "x", null, {}, []];
  for (const times of ["garbage", 7, null, [1], { logs: 7, done: null, habits: "x" },
    ...bad.map(entry => ({ logs: { "2026-09": { "-01": { note: entry } } }, done: { walk: { "2026-09": { "-01": entry } } } }))]) {
    const { records } = restore(empty(), { ...file, data: { ...file.data, times } });
    assert.deepEqual([records.logs["2026-09-01"].note, timeOf(records, NOTE), timeOf(records, TICK)], ["x", undefined, undefined], JSON.stringify(times));
  }
});

test("undo with a copy whose times are not kept leaves none of them behind", () => {
  const prefs = { city: "Bremen" }, current = { ...empty(), prefs, meta: {} };
  const copy = JSON.stringify({ version: 1, savedAt: 5, state: written({ ...empty() }, 100, s => { s.prefs = prefs; }), preferences: "unreadable" });
  const next = undoneRecords({ copy: readUndoCopy(copy), current, storage, cloud: true });
  assert.equal(next.records.times, undefined);
});

test("a newer version is refused, by this app and by 2.3.10, and neither changes the file or the records", () => {
  const file = exported(small()), text = JSON.stringify(file), current = small(), before = JSON.stringify(current);
  assert.throws(() => restore(current, { ...file, schemaVersion: 6 }), /unsupported-backup-version/);
  assert.throws(() => importedBy2310(file), /unsupported-backup-version/);
  assert.equal(importedBy2310({ ...file, schemaVersion: 4 }).data.habits.length, 1, "refused for the version alone");
  assert.deepEqual([JSON.stringify(file), JSON.stringify(current)], [text, before]);
});

// A file is not trusted. Its text is edited here as text: the deepest one is too deep to be written from an object.
const textWith = times => {
  const file = exported(small());
  return JSON.stringify({ ...file, data: { ...file.data, times: "TIMES" } }).replace('"TIMES"', () => times);
};
const entry = () => small().times.logs["2026-09"]["-01"].note;
const noteTimes = value => `{"logs":{"2026-09":{"-01":{"note":${value}}}}}`;

test("an empty box in a file does not take the time this device has for the same text", () => {
  const { records } = restore(small(), JSON.parse(textWith(noteTimes("{}"))));
  assert.equal(timeOf(records, NOTE), 100);
});

test("a name below a record in a file does not travel on into a later day export", () => {
  const { records } = restore(empty(), JSON.parse(textWith(noteTimes(`{"2025-01-01":"${entry()}"}`))));
  assert.ok(!JSON.stringify(exported(records, "day", { date: "2026-09-01" })).includes("2025-01-01"));
});

test("times nested thousands deep do not stop the import", () => {
  const deep = `${'{"a":'.repeat(4000)}"${entry()}"${"}".repeat(4000)}`;
  const raw = JSON.parse(textWith(noteTimes(deep)));
  assert.equal("times" in importedPayload(raw).data, false);
  assert.equal(restore(empty(), raw).records.logs["2026-09-01"].note, "x");
});

test("the times of a good file come through byte for byte", () => {
  const raw = exported(everything());
  assert.equal(JSON.stringify(importedPayload(raw).data.times), JSON.stringify(raw.data.times));
});

test("of mixed times the good entries stay, also under names like __proto__", () => {
  const raw = JSON.parse(textWith(`{"logs":{"2026-09":{"-01":{"note":"100.a","mood":"600","x":[1]},"-02":{}}},
    "done":{"__proto__":{"2026-09":{"-01":-100,"-02":0,"-03":1.5}}},"habits":{"__proto__":"100.","walk":null},
    "weeklyGoals":{"w":{"one":"100.b","two":{"deeper":"100.c"}}},"prefs":"100.d","reviews":7.5,"ledger":{}}`));
  assert.equal(JSON.stringify(importedPayload(raw).data.times), '{"logs":{"2026-09":{"-01":{"note":"100.a"}}},' +
    '"done":{"__proto__":{"2026-09":{"-01":-100}}},"habits":{"__proto__":"100."},"weeklyGoals":{"w":{"one":"100.b"}},"prefs":"100.d"}');
});
