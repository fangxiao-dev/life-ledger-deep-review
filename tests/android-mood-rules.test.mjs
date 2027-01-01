// The mood and habits draft rules and submit, case by case: a date change, the day written elsewhere meanwhile, and what
// is written compared with what the Today page writes. The session around them: android-draft-model.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import "../core/ledger-core.js";
import { i18n } from "../core/i18n.js";
import { moodText } from "../ui/android/capture/mood-text.js";
import { logOn } from "../core/model.js";
import { moodRules } from "../ui/android/capture/mood-draft.js";
import { saveDay } from "../ui/android/capture/mood-submit.js";
import { createDraftSession } from "../ui/android/draft-session.js";

const TODAY = "2026-12-31";
const OTHER = "2026-12-30";
const habit = (id, active = true) => ({ id, active, versions: [{ effectiveDate: "2026-01-01" }] });

// A panel on a record of its own. submit stands in for commit-entry: a change that throws saves nothing.
function panel(logs = {}) {
  const world = {
    data: { logs: structuredClone(logs), habits: [habit("h1"), habit("h2"), habit("gone", false)] },
    today: TODAY, sent: 0, saved: 0, meanwhile: null,
  };
  const submit = async (key, change) => {
    assert.equal(key, "capture");
    world.sent += 1;
    world.meanwhile?.(world.data); // what arrives between the press and the write
    const next = structuredClone(world.data);
    try { change(next); } catch (error) { return { ok: false, error }; }
    world.data = next;
    world.saved += 1;
    return { ok: true };
  };
  // The photo's own cases are android-capture-photo.test.mjs: here the library takes it, and has none to find.
  const photos = { find: async () => null, has: () => true, adopt() {}, drop() {}, save: async () => {} };
  world.rules = moodRules({ data: () => world.data, today: () => world.today, photos,
    commit: row => saveDay({ submit, data: world.data, row, photos, keep: async () => {} }) });
  world.row = world.rules.fresh();
  world.type = patch => { world.row = world.rules.change(world.row, patch); return world.view(); };
  world.view = () => world.rules.view(world.row);
  world.holds = () => world.rules.holds(world.row);
  world.save = () => world.rules.commit(world.row);
  world.write = (day, fields) => { world.data.logs[day] = { ...logOn(world.data, day), ...fields }; };
  return world;
}
const day = (fields = {}) => ({ completed: [], mood: "", moodReason: "", note: "", ...fields });

test("date change: taps give way to the new day's record, and the notice is said once", () => {
  const world = panel({ [OTHER]: day({ mood: "低落", completed: ["h2"] }) });
  world.type({ mood: "很好" });
  world.type({ completed: ["h1"] });
  let view = world.type({ date: OTHER });
  assert.deepEqual([view.date, view.mood, view.completed, view.swapped], [OTHER, "低落", ["h2"], true]);
  assert.deepEqual(Object.keys(world.row.values), ["date"]);
  assert.equal(world.type({ note: "条目" }).swapped, false, "gone with the next change");
  view = world.type({ date: null });
  assert.deepEqual([view.date, view.mood, view.completed, view.swapped], [TODAY, "", [], false], "not brought back");
});

test("date change: gone with the panel too, and not said when nothing was tapped", () => {
  const world = panel();
  world.type({ note: "条目" });
  assert.equal(world.type({ date: OTHER }).swapped, false);
  world.type({ date: null });
  world.type({ mood: "很好" });
  assert.equal(world.type({ date: OTHER }).swapped, true);
  assert.equal(world.rules.done(world.row), false);
  assert.equal(world.view().swapped, false, "read again at the next opening");
  world.type({ mood: "很好" });
  world.type({ mood: "" });
  assert.equal(world.type({ date: null }).swapped, false, "picked and taken back is nothing picked");
});

test("date change: the same day picked again drops nothing", () => {
  const world = panel();
  world.type({ mood: "很好", completed: ["h1"] });
  const view = world.type({ date: TODAY });
  assert.deepEqual([view.mood, view.completed, view.swapped], ["很好", ["h1"], false]);
  assert.equal(world.row.values.date, TODAY, "picked by hand");
});

test("date change there and back never covers a mood or tick made elsewhere since", async () => {
  const world = panel();
  world.type({ mood: "很好", completed: ["h1"] });
  world.type({ date: OTHER });
  world.write(TODAY, { mood: "低落", completed: ["h2"] });
  const view = world.type({ date: null });
  assert.deepEqual([view.mood, view.completed], ["低落", ["h2"]]);
  assert.deepEqual(await world.save(), { ok: true });
  assert.equal(world.sent, 0, "nothing to write");
});

test("date change: words and the reason go along; onto an empty day they are written without asking", async () => {
  const world = panel({ [TODAY]: day({ moodReason: "原因 1" }) });
  world.type({ note: "条目", reason: "原因 2" });
  const view = world.type({ date: OTHER });
  assert.deepEqual([view.note, view.reason, view.mood, view.conflict], ["条目", "原因 2", "", null], "a reason without a mood too");
  assert.deepEqual(await world.save(), { ok: true });
  assert.deepEqual(world.data.logs[OTHER], day({ note: "条目", moodReason: "原因 2" }));
  assert.deepEqual(world.data.logs[TODAY], day({ moodReason: "原因 1" }), "today as it was");
});

test("date change: an emptied text stays behind, and the new day's shows", async () => {
  const world = panel({ [TODAY]: day({ note: "今天的", moodReason: "今天的原因" }), [OTHER]: day({ note: "那天的", moodReason: "那天的原因" }) });
  world.type({ note: "", reason: "  " });
  const view = world.type({ date: OTHER });
  assert.deepEqual([view.note, view.reason, view.conflict], ["那天的", "那天的原因", null]);
  assert.deepEqual(Object.keys(world.row.values), ["date"]);
  assert.deepEqual(await world.save(), { ok: true });
  assert.equal(world.sent, 0);
});

test("date change: words not touched stay behind", () => {
  const world = panel({ [TODAY]: day({ note: "今天的" }), [OTHER]: day({ note: "那天的" }) });
  world.type({ reason: "原因" });
  assert.equal(world.type({ date: OTHER }).note, "那天的");
});

test("date change onto a day with its own text: asked first, nothing written", async () => {
  const world = panel({ [OTHER]: day({ note: "那天的", moodReason: "那天的原因" }) });
  world.type({ note: "条目", reason: "原因", mood: "很好" });
  world.type({ date: OTHER });
  assert.deepEqual(world.view().conflict, { reason: "那天的原因", note: "那天的" });
  assert.deepEqual(await world.save(), { ok: false, error: "changed" });
  assert.deepEqual([world.sent, world.data.logs[OTHER].note], [0, "那天的"]);
  world.type({ note: "条目 2" });
  assert.equal(world.view().conflict.note, "那天的", "typing on does not answer the question");
  world.type({ seen: world.view().conflict });
  assert.deepEqual(await world.save(), { ok: true });
  assert.deepEqual(world.data.logs[OTHER], day({ note: "条目 2", moodReason: "原因" }));
});

test("date change: a text already there is asked about even when it reads like the one first seen", async () => {
  const world = panel({ [TODAY]: day({ note: "同样的" }), [OTHER]: day({ note: "同样的" }) });
  world.type({ note: "条目" });
  world.type({ date: OTHER });
  assert.deepEqual(await world.save(), { ok: false, error: "changed" });
  assert.equal(world.data.logs[OTHER].note, "同样的");
});

test("date locked while the photo is on its day and the record is not; removing it unlocks", async () => {
  const world = panel();
  world.type({ note: "条目", photo: { backupId: "p1", savedOn: TODAY } });
  for (const date of [OTHER, null]) {
    const view = world.type({ date });
    assert.deepEqual([view.date, view.dateLocked], [TODAY, true]);
  }
  assert.equal("date" in world.row.values, false, "a refused pick is not recorded");
  // Killed and read back from storage.
  world.row = structuredClone(world.row);
  assert.equal(await world.rules.done(world.row), false);
  assert.equal(world.type({ date: OTHER }).date, TODAY);
  world.type({ photo: null });
  assert.equal(world.view().dateLocked, false);
  assert.equal(world.type({ date: OTHER }).date, OTHER);
});

test("a photo alone is a draft, may be submitted, and leaves the record alone; not yet saved it does not lock", async () => {
  const world = panel();
  world.type({ photo: { backupId: "p1", savedOn: "" } });
  assert.equal(world.holds(), true);
  assert.equal(world.type({ date: OTHER }).date, OTHER);
  assert.deepEqual(await world.save(), { ok: true });
  assert.deepEqual([world.sent, world.data.logs], [0, {}]);
});

test("a mood or tick made elsewhere since wins, and the draft's is gone for good", async () => {
  const world = panel();
  world.type({ mood: "很好", completed: ["h1"] });
  world.write(TODAY, { mood: "低落" });
  assert.deepEqual([world.view().mood, world.view().completed], ["低落", ["h1"]]);
  world.type({ note: "条目" });
  assert.equal("mood" in world.row.values, false);
  world.write(TODAY, { mood: "" }); // back to what the draft first saw
  assert.equal(world.view().mood, "");
  assert.deepEqual(await world.save(), { ok: true });
  assert.deepEqual(world.data.logs[TODAY], day({ note: "条目", completed: ["h1"] }));
});

test("a tap on what was made the same elsewhere counts again", async () => {
  const world = panel();
  world.type({ mood: "很好", completed: ["h1"] });
  world.write(TODAY, { mood: "很好", completed: ["h1"] });
  assert.equal(world.holds(), false, "on record already");
  const view = world.type({ mood: "平静", completed: [] });
  assert.deepEqual([view.mood, view.completed], ["平静", []]);
  await world.save();
  assert.deepEqual(world.data.logs[TODAY], day({ mood: "平静" }));
});

test("a text written elsewhere since is kept in the box and asked about; no save at all until then", async () => {
  const world = panel({ [TODAY]: day({ note: "原文" }) });
  world.type({ note: "我的", mood: "很好" });
  world.write(TODAY, { note: "别处" });
  assert.deepEqual([world.view().note, world.view().conflict], ["我的", { note: "别处" }]);
  assert.deepEqual(await world.save(), { ok: false, error: "changed" });
  assert.equal(world.sent, 0);
  // Written again while the dialog was up: agreeing to the old text is not agreeing to the new one.
  world.type({ seen: { note: "别处" } });
  world.write(TODAY, { note: "又改了" });
  assert.deepEqual(await world.save(), { ok: false, error: "changed" });
  assert.equal(world.data.logs[TODAY].note, "又改了");
});

test("a text written between the press and the write: nothing is saved", async () => {
  const world = panel();
  world.type({ note: "我的", mood: "很好" });
  world.meanwhile = data => { data.logs[TODAY] = day({ note: "别处" }); };
  assert.deepEqual(await world.save(), { ok: false, error: "changed" });
  assert.deepEqual([world.sent, world.saved, world.data.logs[TODAY]], [1, 0, day({ note: "别处" })]);
});

test("a tap and a field written between the press and the write stay", async () => {
  const world = panel();
  world.type({ mood: "很好", completed: ["h1"] });
  world.meanwhile = data => { data.logs[TODAY] = day({ mood: "低落", note: "别处" }); };
  assert.deepEqual(await world.save(), { ok: true });
  assert.deepEqual(world.data.logs[TODAY], day({ mood: "低落", note: "别处", completed: ["h1"] }));
});

test("only what was touched is written, and changing or clearing the mood keeps the reason (R32)", async () => {
  const before = { completed: ["h2", "gone"], mood: "很好", moodReason: "原因", note: "条目", extra: 7 };
  for (const mood of ["低落", ""]) {
    const world = panel({ [TODAY]: before });
    world.type({ mood, reason: "原因" }); // the picker reports both
    world.write(TODAY, { note: "别处" });
    await world.save();
    assert.deepEqual(world.data.logs[TODAY], { ...before, mood, note: "别处" });
  }
});

test("a habit that is not on that day is left out", async () => {
  const world = panel();
  world.type({ completed: ["gone", "h1"] });
  assert.deepEqual(world.view().completed, ["h1"]);
  world.data.habits = [habit("h1", false), habit("h2")];
  assert.equal(world.holds(), false);
});

// The clock or the time zone goes back behind the draft: it stays on its day, and that is where it is saved.
for (const [days, back] of [[1, OTHER], [2, "2026-12-29"]]) {
  test(`today set back ${days} day(s): the draft keeps its day, on screen and in the record, and today is not touched`, async () => {
    const logs = { [TODAY]: day({ mood: "平静", completed: ["h2"] }), [back]: day({ mood: "低落", completed: ["h2"], note: "那天" }) };
    const world = panel(logs);
    world.type({ mood: "很好", completed: ["h1", "h2"], reason: "原因", note: "条目" });
    world.today = back;
    const view = world.view();
    assert.deepEqual([view.date, view.mood, view.completed, view.reason, view.note], [TODAY, "很好", ["h2", "h1"], "原因", "条目"]);
    assert.equal(world.type({ note: "条目，后来又写" }).date, TODAY); // going on writing does not move it either
    assert.deepEqual(await world.save(), { ok: true });
    assert.deepEqual(world.data.logs, { [TODAY]: day({ mood: "很好", completed: ["h2", "h1"], moodReason: "原因", note: "条目，后来又写" }), [back]: logs[back] });
  });
}

test("today set back behind a draft: a mood alone is kept, and “use today” swaps the taps", () => {
  const world = panel({ "2026-12-29": day({ mood: "低落" }) });
  world.type({ mood: "很好" });
  world.today = "2026-12-29";
  assert.equal(world.rules.done(world.row), false);
  const view = world.type({ date: null });
  assert.deepEqual([view.date, view.mood, view.swapped], ["2026-12-29", "低落", true]);
});

// The real session over a storage that outlives it: boot() again is an app that kept only what was stored.
function app(logs) {
  const world = panel(logs);
  let disk;
  const store = {
    read: async () => structuredClone(disk),
    put: async (form, row) => { disk = structuredClone(row); return true; },
    remove: async () => { disk = undefined; return true; },
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  let session;
  world.boot = () => {
    session = createDraftSession({ form: "capture", rules: world.rules, store, on: { writeFailed: assert.fail, failed() {}, saved() {} } });
  };
  world.open = async () => { session.open(); await settle(); return world.rules.view(session.getState().row); };
  world.change = async patch => { session.change(patch); await settle(); };
  world.close = () => session.close();
  world.submit = async () => { await session.save(); await settle(); };
  world.stored = () => disk;
  world.boot();
  return world;
}

// The panel picks and writes; the Today page changes the same item, the panel is only looked at, and the Today page
// changes it back.
for (const [name, start, patch, changed, back] of [
  ["a mood that gave way", { mood: "平静" }, { mood: "很好" }, { mood: "低落" }, { mood: "平静" }],
  ["a mood made the same elsewhere", { mood: "平静" }, { mood: "很好" }, { mood: "很好" }, { mood: "平静" }],
  ["a habit ticked in both", { completed: [] }, { completed: ["h1"] }, { completed: ["h1"] }, { completed: [] }],
  ["a habit unticked in both", { completed: ["h1"] }, { completed: [] }, { completed: [] }, { completed: ["h1"] }],
]) {
  test(`${name} does not come back once the panel was opened: the Today page's last choice stays`, async () => {
    const world = app({ [TODAY]: day(start) });
    await world.open();
    await world.change(patch);
    await world.change({ note: "散步" });
    world.close();
    world.write(TODAY, changed);
    await world.open();
    world.close();
    assert.deepEqual(world.stored().values, { note: "散步" }, "dropped in storage too, the words kept");
    world.boot(); // only the storage is left
    world.write(TODAY, back);
    await world.open();
    await world.submit();
    assert.deepEqual(world.data.logs[TODAY], day({ ...back, note: "散步" }));
    assert.equal(world.stored(), undefined);
  });
}

test("only the mood changed on Today: the draft's ticks, reason and note stay, stored, after a restart and submitted", async () => {
  const world = app({ [TODAY]: day() });
  await world.open();
  await world.change({ mood: "很好" });
  await world.change({ completed: ["h1", "h2"] });
  await world.change({ reason: "原因" });
  await world.change({ note: "条目" });
  world.close();
  world.write(TODAY, { mood: "低落" });
  const kept = { reason: "原因", note: "条目", habits: { h1: true, h2: true } };
  const shown = view => [view.mood, view.completed, view.reason, view.note];
  assert.deepEqual(shown(await world.open()), ["低落", ["h1", "h2"], "原因", "条目"]);
  assert.deepEqual(world.stored().values, kept);
  world.boot(); // only the storage is left
  assert.deepEqual(shown(await world.open()), ["低落", ["h1", "h2"], "原因", "条目"]);
  await world.submit();
  assert.deepEqual(world.data.logs[TODAY], day({ mood: "低落", completed: ["h1", "h2"], moodReason: "原因", note: "条目" }));
  assert.equal(world.stored(), undefined);
});

// The old writes, copied from the Today page: setMood and toggleHabit (ui/today-actions.js), the reason dialog and the
// day note (ui/views/DailyToolCard.jsx). Each reads logOn(), the getLog() of the page, and writes the whole day back.
const OLD = {
  mood: (data, mood) => { const current = logOn(data, TODAY); data.logs[TODAY] = { ...current, mood, moodReason: current.moodReason || "" }; },
  reason: (data, text) => { data.logs[TODAY] = { ...logOn(data, TODAY), mood: logOn(data, TODAY).mood, moodReason: text.trim() }; },
  note: (data, note) => { data.logs[TODAY] = { ...logOn(data, TODAY), note }; },
  toggle: (data, id) => {
    const done = !logOn(data, TODAY).completed.includes(id);
    const latest = { ...logOn(data, TODAY), completed: logOn(data, TODAY).completed.filter(item => item !== id) };
    if (done) latest.completed.push(id);
    data.logs[TODAY] = latest;
  },
};

test("the same mood, reason, habits and note are written field for field as the Today page writes them", async () => {
  const starts = {
    "no record": undefined,
    "a full day": day({ completed: ["h1", "gone"], mood: "低落", moodReason: "旧", note: "旧", extra: 7 }),
    "an old day without fields": { mood: "很好" },
    "ticks only": { completed: ["h2"] },
    "a null mood": { completed: ["h1"], mood: null, note: "" },
  };
  const edits = [
    [{ mood: "平静" }, data => OLD.mood(data, "平静")],
    [{ reason: " 原因 \n" }, data => OLD.reason(data, " 原因 \n")],
    [{ note: " 条目\n第二行 " }, data => OLD.note(data, " 条目\n第二行 ")],
    [{ tick: "h1" }, data => OLD.toggle(data, "h1")],
    [{ tick: "h2" }, data => OLD.toggle(data, "h2")],
  ];
  // Each edit alone, then all of them in one submit.
  for (const [name, start] of Object.entries(starts)) {
    for (const chosen of [...edits.map(edit => [edit]), edits]) {
      const world = panel(start ? { [TODAY]: start } : {});
      const old = { logs: structuredClone(world.data.logs) };
      for (const [patch, write] of chosen) {
        const { completed } = world.view();
        world.type(patch.tick ? { completed: completed.includes(patch.tick) ? completed.filter(id => id !== patch.tick) : [...completed, patch.tick] } : patch);
        // The reason dialog writes the mood it was opened for; a day without one gets none from the panel.
        if (patch.reason && !logOn(old, TODAY).mood) old.logs[TODAY] = { ...logOn(old, TODAY), moodReason: patch.reason.trim() };
        else write(old);
      }
      assert.deepEqual(await world.save(), { ok: true });
      assert.deepEqual(world.data.logs, old.logs, `${name}: ${chosen.map(([patch]) => Object.keys(patch)[0]).join(", ")}`);
    }
  }
});

test("the moods are called what Today calls them", () => {
  for (const [lang, { picker }] of Object.entries(moodText)) assert.deepEqual(picker.moods, i18n[lang].mood.values, lang);
});
