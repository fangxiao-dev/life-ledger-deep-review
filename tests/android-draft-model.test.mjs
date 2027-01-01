// The draft session against a storage and a commit the test drives by hand: every state that up to five steps reach,
// with every step from it, then longer random sequences (fixed seed). Both forms run with their real rules: money, and mood and habits, whose
// day record is also written elsewhere meanwhile, and whose photo goes to a library that may refuse it or lose it to
// another page.
import assert from "node:assert/strict";
import test from "node:test";
import "../core/ledger-core.js";
import { createDraftSession, SLOW_WRITE_MS, viewOf } from "../ui/android/draft-session.js";
import { moneyRules } from "../ui/android/capture/money-draft.js";
import { saveEntry } from "../ui/android/capture/money-submit.js";
import { moodRules } from "../ui/android/capture/mood-draft.js";
import { saveDay } from "../ui/android/capture/mood-submit.js";
import { createMoodPhoto } from "../ui/android/capture/mood-photo.js";
import { compress, library } from "./helpers/photo-library.mjs";

console.error = console.warn = () => {}; // the session and the photo report each made-up failure

const L = globalThis.LifeLedgerLedger;
// A short category list: the model is about the draft, and a full one makes every step dearer.
const full = L.normalize(null, { lang: "zh" });
const BOOK = { ...full, categories: full.categories.filter(item => ["dining", "groceries", "other", "salary"].includes(item.defaultSlug)) };
const DAY = "2026-11-25";
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
const settle = () => new Promise(resolve => setImmediate(resolve));
const copy = value => value === undefined ? undefined : structuredClone(value);

// Each form says how to type into it, when that is a draft (said here, not by its rules), what of it must survive,
// and what is on record.
const money = {
  name: "money",
  rules: world => moneyRules({
    ledger: () => world.ledger,
    today: () => world.today,
    newId: () => `id${world.count += 1}`,
    commit: (value, recordId) => saveEntry({ submit: world.submit, ledger: world.ledger, value, recordId, today: world.today, lang: "zh" }),
  }),
  inputs: {
    type: world => ({ expression: String(world.count += 1) }),
    note: world => ({ note: `n${world.count += 1}` }),
    date: world => ({ date: shift(world.today, -3) }),
    pickToday: world => ({ date: world.today }),
    today: () => ({ date: null }),
    clear: () => ({ expression: "", note: "" }),
    option: () => ({ kind: "income", kindTouched: true }),
  },
  // An amount, a note or a day picked by hand; choices alone are none.
  draft: (world, view) => Boolean(view.expression || view.note || world.picked),
  content: view => [view.expression, view.note, view.date],
  empty: view => !view.expression && !view.note,
  shown: view => ({ amount: view.expression, note: view.note, date: view.date }),
  // What the ledger holds for a row's entry, and whether it is what the screen said.
  booked: (world, row) => world.ledger.transactions.some(entry => entry.id === row.recordId),
  checkRecord(world, { shown, row }) {
    const entries = world.ledger.transactions.filter(entry => entry.id === row.recordId);
    assert.equal(entries.length, 1, "one entry per id");
    assert.deepEqual([Math.abs(entries[0].amountMinor), entries[0].date], [Number(shown.amount) * 100, shown.date], "what was on screen");
  },
  remove(world) { world.ledger = { ...world.ledger, transactions: world.ledger.transactions.slice(0, -1) }; },
  removable: world => world.ledger.transactions.length > 0,
};

const HABITS = [{ id: "h1", active: true, versions: [{ effectiveDate: "2026-01-01" }] }];
const TEXTS = ["reason", "note"];
const recordOn = (world, date) => {
  const log = world.logs[date] || {};
  return { mood: log.mood || "", reason: log.moodReason || "", note: log.note || "", ticked: Boolean(log.completed?.includes("h1")) };
};
const fieldsOf = view => ({ mood: view.mood, reason: view.reason, note: view.note, ticked: view.completed.includes("h1") });
const differs = (world, view) => {
  const record = recordOn(world, view.date);
  return Object.entries(fieldsOf(view)).some(([key, value]) => value !== record[key]);
};
const isEditing = world => world.panel && world.session.getState().phase === "editing";
const dayRecord = world => ({ logs: world.logs, habits: HABITS });

// Someone else writes the day the draft is about (today without one). The taps and words on screen tell what must
// happen then, without asking the rules: a pick gives way to the later one, typed words stay.
function elsewhere(world, write) {
  const state = world.session.getState();
  const date = (state.row || world.disk)?.date || world.today;
  const watching = isEditing(world) && state.row.date === date;
  const before = watching ? world.rules.view(state.row) : null;
  const was = recordOn(world, date);
  const log = world.logs[date] || {};
  world.logs = { ...world.logs, [date]: { completed: [], mood: "", moodReason: "", note: "", ...log, ...write(log, `e${world.count += 1}`) } };
  const now = recordOn(world, date);
  world.previous = { ...world.previous, [date]: log };
  for (const key of Object.keys(now)) if (now[key] !== was[key]) world.changedSince.add(`${date} ${key}`);
  if (!watching || state.direct) {
    world.unsure = true;
    return;
  }
  const after = world.rules.view(state.row);
  if (now.mood !== was.mood) assert.equal(after.mood, now.mood, "the pick made later wins");
  for (const key of TEXTS) if (before[key] !== was[key]) assert.equal(after[key], before[key], `typed words stay (${key})`);
  world.want = mood.draft(world, after) ? mood.content(after) : null;
}

// The other place sets a day back to what it was before. Only with the panel closed: it covers the other pages.
function elsewhereBack(world) {
  const [date, log] = Object.entries(world.previous)[0];
  const was = recordOn(world, date);
  world.logs = { ...world.logs, [date]: log };
  delete world.previous[date];
  const now = recordOn(world, date);
  for (const key of Object.keys(now)) if (now[key] !== was[key]) world.changedSince.add(`${date} ${key}`);
  world.unsure = true;
}

// A mood or tick an opening showed as the record has it stays the record's until it is tapped again.
const TAPS = ["mood", "ticked"];
function checkSettled(world, opened) {
  if (!isEditing(world) || world.session.getState().direct) return;
  const view = world.rules.view(world.session.getState().row);
  const shown = fieldsOf(view), record = recordOn(world, view.date);
  for (const key of TAPS) {
    const item = `${view.date} ${key}`;
    if (world.settled.has(item)) assert.equal(shown[key], record[key], `a tap that was dropped does not come back (${key})`);
    else if (opened && shown[key] === record[key]) world.settled.add(item);
  }
}

// Every field is as it was on screen; one written elsewhere since the press keeps what was written there.
function checkDay(world, shown, before) {
  const record = recordOn(world, shown.date);
  for (const [key, value] of Object.entries(record)) {
    if (world.changedSince.has(`${shown.date} ${key}`)) {
      if (before) assert.equal(value, before[key], `written elsewhere after the press, it stays (${key})`);
    } else assert.equal(value, shown[key], `what was on screen (${key})`);
  }
}

const mood = {
  name: "mood",
  looksUp: true, // whether it is saved is looked up: that may answer late, or never ("stall")
  rules: world => {
    // A new memory at each start; the library outlives it.
    const store = {
      ...world.library.store,
      save: (date, blob, width, height, id) => {
        // Said here and asserted after the step: a throw in here is a failed save to the submit.
        if (world.library.rows.some(row => row.backupId === id && row.date !== date)) world.violation = "one photo on two days";
        if (world.wasDirect) world.excused.add(id);
        return world.library.store.save(date, blob, width, height, id);
      },
    };
    world.photos = createMoodPhoto({ store, compress });
    const keep = async row => {
      if (world.session.getState().direct) return;
      world.keeping = true;
      await world.keep(row);
      world.keeping = false;
    };
    const rules = moodRules({
      data: () => dayRecord(world),
      today: () => world.today,
      photos: world.photos,
      commit: row => saveDay({ submit: world.submit, data: dayRecord(world), row, photos: world.photos, keep }),
    });
    const done = row => world.stalled ? new Promise(resolve => world.checks.push(() => resolve(rules.done(row)))) : rules.done(row);
    return { ...rules, done };
  },
  inputs: {
    type: world => ({ mood: String(world.count += 1) }),
    note: world => ({ reason: `r${world.count += 1}` }),
    write: world => ({ note: `n${world.count += 1}` }),
    tick: world => ({ completed: world.rules.view(world.session.getState().row).completed.includes("h1") ? [] : ["h1"] }),
    date: world => ({ date: shift(world.today, -3) }),
    pickToday: world => ({ date: world.today }),
    today: () => ({ date: null }),
    clear: () => ({ mood: "", reason: "", note: "" }),
  },
  // The user agrees to replace the texts the dialog shows.
  confirm(world, view) {
    for (const key of Object.keys(view.conflict)) world.saw.add(JSON.stringify([view.date, key, view.conflict[key]]));
    return { seen: view.conflict };
  },
  elsewhereTap: world => elsewhere(world, (log, value) => ({ mood: value, completed: ["h1"] })),
  elsewhereText: world => elsewhere(world, (log, value) => ({ note: value, moodReason: value })),
  elsewhereBack,
  tapped(world, patch, date) {
    if ("mood" in patch) world.settled.delete(`${date} mood`);
    if ("completed" in patch) world.settled.delete(`${date} ticked`);
  },
  checkSettled,
  draft: (world, view) => world.picked || differs(world, view) || Boolean(view.photo),
  content: view => [view.mood, view.reason, view.note, view.completed.includes("h1"), view.date, view.photo],
  empty: (view, world) => !differs(world, view) && !view.photo, // nothing left over: the day's record, whatever it is
  shown: view => ({ ...fieldsOf(view), date: view.date, photo: view.photo }),
  // Nothing in the draft that the record does not already say.
  booked: (world, row) => {
    const record = recordOn(world, row.date);
    const { date, habits = {}, photo, ...typed } = row.values;
    return !date && !photo && Object.entries(typed).every(([key, value]) => record[key] === value) && Object.entries(habits).every(([, done]) => record.ticked === done);
  },
  // What the user has had on screen as the record's own text.
  after(world) {
    if (!isEditing(world)) return;
    const view = world.rules.view(world.session.getState().row);
    const record = recordOn(world, view.date);
    for (const key of TEXTS) if (view[key] && view[key] === record[key]) world.saw.add(JSON.stringify([view.date, key, view[key]]));
  },
  checkRecord(world, { shown }, before) {
    checkDay(world, shown, before);
    for (const key of TEXTS) {
      if (before[key] && recordOn(world, shown.date)[key] !== before[key]) {
        assert.ok(world.saw.has(JSON.stringify([shown.date, key, before[key]])), `no text is replaced that was never on screen (${key})`);
      }
    }
  },
  // Also when there was nothing to write and nothing was sent.
  saved: (world, { shown }) => {
    checkDay(world, shown);
    if (!shown.photo) return;
    assert.deepEqual(world.library.rows.filter(row => row.backupId === shown.photo).map(row => row.date), [shown.date], "the photo, once, on its day");
    world.booked.add(shown.photo);
  },
  // A direct entry is a later write for the older draft: its picks give way, its words stay.
  directSaved(world, { shown }, before) {
    if (!world.want || world.want[4] !== shown.date) return;
    const now = recordOn(world, shown.date);
    let [picked, reason, note, ticked, date] = world.want;
    if (now.mood !== before.mood) picked = now.mood;
    if (now.ticked !== before.ticked) ticked = now.ticked;
    const view = { mood: picked, reason, note, completed: ticked ? ["h1"] : [], date, photo: world.want[5] };
    world.want = mood.draft(world, view) ? mood.content(view) : null;
  },
  remove(world) { world.logs = {}; },
  removable: world => Object.keys(world.logs).length > 0,
};

function makeWorld(form) {
  const world = {
    today: DAY, count: 0, picked: false, ledger: BOOK, logs: {}, disk: undefined, changedSince: new Set(), saw: new Set(),
    settled: new Set(), previous: {},
    library: library(), booked: new Set(), excused: new Set(), keeping: false, violation: "",
    io: [], commit: null, timers: [], clock: 0, toasts: [], panel: false, stalled: false, checks: [],
    typing: false, mustTell: 0, // writes of typed input that failed or stayed unanswered: the user hears of each
    // The content the next opening must show; unsure: the app was killed with it not yet stored, or an accepted case.
    want: null, unsure: false,
    // unseen: the stored row has not been read by this run of the app, or the last try to read it brought nothing.
    unseen: true, reads: 0,
  };
  const request = (kind, run) => new Promise((resolve, reject) => {
    const read = kind === "read" && (world.reads += 1);
    if (read) world.unseen = true;
    world.io.push({
      kind, at: world.clock, typed: world.typing, fail: () => (read ? reject(new Error("read")) : resolve(false)),
      ok: () => {
        if (read === world.reads && world.session.getState().phase === "reading") world.unseen = false;
        resolve(run());
      },
    });
  });
  const writes = () => {
    const state = world.session.getState();
    assert.ok(!state.direct && !world.unseen, "a stored row that was not read is neither written nor removed");
  };
  const store = {
    read: () => request("read", () => copy(world.disk)),
    put: (_, row) => { writes(); const kept = copy(row); return request("put", () => { world.disk = kept; return true; }); },
    remove: () => { writes(); return request("delete", () => { world.disk = undefined; return true; }); },
  };
  world.submit = (key, change) => new Promise((resolve, reject) => {
    assert.equal(world.commit, null, "sent once");
    const commit = world.commit = {
      ran: false, landed: false, error: undefined,
      land() {
        commit.ran = true;
        const data = { ledger: world.ledger, logs: structuredClone(world.logs), habits: HABITS };
        const before = commit.sent && form === mood ? recordOn(world, commit.sent.shown.date) : null;
        try {
          change(data);
        } catch (error) {
          if (error.message !== "changed") throw error;
          commit.error = error;
          return;
        }
        [world.ledger, world.logs, commit.landed] = [data.ledger, data.logs, true];
        form.checkRecord(world, commit.sent, before);
        if (!world.wasDirect) world.want = null; // on record: the draft has done its work
        else form.directSaved?.(world, commit.sent, before);
      },
      answer() { world.commit = null; resolve({ ok: commit.landed, error: commit.error }); },
      throw() { world.commit = null; reject(new Error("boom")); },
    };
    commit.sent = world.sent;
  });
  world.keep = row => store.put(form.name, row);
  const timers = {
    setTimeout: (run, ms) => { const timer = { at: world.clock + ms, run }; world.timers.push(timer); return timer; },
    clearTimeout: timer => { const at = world.timers.indexOf(timer); if (at >= 0) world.timers.splice(at, 1); },
  };
  world.boot = () => {
    world.unseen = true;
    world.rules = form.rules(world);
    world.session = createDraftSession({
      form: form.name, rules: world.rules, store, timers,
      on: {
        writeFailed: () => world.toasts.push("write"),
        failed: () => world.toasts.push("failed"),
        saved: () => {
          world.panel = false;
          if (!world.wasDirect) world.want = null;
          form.saved?.(world, world.sent);
        },
      },
    });
  };
  world.boot();
  return world;
}

const visible = world => world.panel && viewOf(world.session.getState()).shown;
const contentOf = world => form => form.content(world.rules.view(world.session.getState().row));

const input = name => ({
  when: (world, form) => visible(world) && Boolean(form.inputs[name]),
  run(world, form) {
    const before = world.session.getState();
    const view = viewOf(before);
    const patch = form.inputs[name](world);
    const sent = world.io.length;
    world.typing = true;
    world.session.change(patch);
    world.typing = false;
    const after = world.session.getState();
    if (!view.locked) form.tapped?.(world, patch, world.rules.view(after.row).date);
    if (view.locked) {
      assert.equal(after, before, "nothing is taken while the form is disabled");
      assert.equal(world.io.length, sent);
      return;
    }
    assert.notEqual(after.row, before.row, "an enabled form takes the input");
    const onScreen = world.rules.view(after.row);
    const was = world.rules.view(before.row);
    // A stored photo holds its day: a date asked for is not taken.
    if ("date" in patch && was.dateLocked) {
      assert.equal(onScreen.date, was.date, "the locked date stays");
      delete patch.date;
    }
    for (const [key, value] of Object.entries(patch)) {
      const sorted = item => Array.isArray(item) ? [...item].sort() : item;
      if (key in onScreen) assert.deepEqual(sorted(onScreen[key]), sorted(value ?? world.today), `what was just typed is on screen (${key})`);
    }
    if (view.direct) return; // gone when the panel is closed
    if ("date" in patch) world.picked = patch.date !== null;
    const shown = world.rules.view(after.row);
    world.want = form.draft(world, shown) ? form.content(shown) : null;
    world.unsure = false;
  },
});

const open = day => ({
  when: world => !world.panel,
  run(world) {
    world.brought = day && shift(world.today, day);
    world.panel = true;
    world.session.open(world.brought);
  },
});

function tell(world, item) {
  if (item.typed && !item.told) world.mustTell += 1;
  item.told = true;
}

// Time passes: the timers that fall due run, in their order.
function pass(world, ms) {
  world.clock += ms;
  for (const item of world.io) if (world.clock - item.at >= SLOW_WRITE_MS) tell(world, item);
  const due = world.timers.filter(timer => timer.at <= world.clock).sort((a, b) => a.at - b.at);
  for (const timer of due) if (world.timers.includes(timer)) world.timers.splice(world.timers.indexOf(timer), 1) && timer.run();
}

const ACTIONS = {
  open: open(0),
  openPast: open(-2),
  type: input("type"),
  note: input("note"),
  date: input("date"),
  pickToday: input("pickToday"),
  today: input("today"),
  clear: input("clear"),
  option: input("option"),
  write: input("write"),
  tick: input("tick"),
  confirm: {
    when: (world, form) => Boolean(form.confirm) && isEditing(world) && Boolean(world.rules.view(world.session.getState().row).conflict),
    run(world, form) {
      world.session.change(form.confirm(world, world.rules.view(world.session.getState().row)));
      const view = world.rules.view(world.session.getState().row);
      assert.equal(view.conflict, null, "agreed to: nothing left to ask");
      if (!world.session.getState().direct) [world.want, world.unsure] = [form.draft(world, view) ? form.content(view) : null, false];
    },
  },
  elsewhereTap: { when: (world, form) => Boolean(form.elsewhereTap), run: (world, form) => form.elsewhereTap(world) },
  elsewhereText: { when: (world, form) => Boolean(form.elsewhereText), run: (world, form) => form.elsewhereText(world) },
  elsewhereBack: {
    when: (world, form) => Boolean(form.elsewhereBack) && !world.panel && !world.commit && Object.keys(world.previous).length > 0,
    run: (world, form) => form.elsewhereBack(world),
  },
  save: {
    when: visible,
    run(world, form) {
      const state = world.session.getState();
      if (state.phase === "editing") {
        world.sent = { shown: form.shown(world.rules.view(state.row)), row: state.row };
        world.wasDirect = Boolean(state.direct);
        world.changedSince.clear();
      }
      world.session.save().catch(() => {});
      world.session.save().catch(() => {}); // two taps at once
    },
  },
  close: { when: world => world.panel, run(world) { world.panel = false; world.session.close(); } },
  retry: { when: world => visible(world) && world.session.getState().phase === "unread", run: world => world.session.retry() },
  direct: { when: world => visible(world) && world.session.getState().phase === "unread", run: world => world.session.direct() },
  midnight: { when: world => world.today === DAY, run: world => { world.today = shift(world.today, 1); } },
  removeRecord: {
    when: (world, form) => !world.commit && form.removable(world),
    run(world, form) {
      form.remove(world);
      // Accepted (issue 13): a row whose removal never landed shows again once its entry is deleted.
      if (world.disk || world.io.some(item => item.kind === "put")) world.unsure = true;
    },
  },
  kill: {
    when: world => world.clock > 0 || world.io.length > 0 || world.commit !== null || world.panel || world.disk !== undefined,
    run(world, form) {
      // Only what is stored outlives it.
      const row = world.disk && world.rules.holds(world.disk) && !form.booked(world, world.disk) ? world.disk : null;
      if (JSON.stringify(row && form.content(world.rules.view(row))) !== JSON.stringify(world.want)) world.unsure = true;
      // A dropped tap whose write never got to the storage is still there.
      if (world.io.some(item => item.kind !== "read") || world.toasts.includes("write")) world.settled.clear();
      // Only a draft write that failed, or a direct entry, leaves a stored photo no draft knows.
      for (const { backupId } of world.library.rows) {
        if (world.booked.has(backupId) || world.disk?.values.photo?.backupId === backupId) continue;
        assert.ok(world.excused.has(backupId) || world.toasts.includes("write"), "a stored photo is not lost track of");
        world.excused.add(backupId);
      }
      if (world.disk?.values.photo && !world.library.rows.some(row => row.backupId === world.disk.values.photo.backupId)) world.unsure = true;
      world.io = [];
      world.keeping = false;
      world.checks = [];
      world.timers = [];
      world.commit = null;
      world.panel = false;
      world.boot();
    },
  },
  ok: { when: world => world.io.length > 0, run: world => world.io.shift().ok() },
  fail: {
    when: world => world.io.length > 0,
    run(world) {
      const item = world.io.shift();
      tell(world, item);
      item.fail();
    },
  },
  land: { when: world => world.commit && !world.commit.ran, run: world => world.commit.land() },
  answer: { when: world => world.commit !== null, run: world => world.commit.answer() },
  throw: { when: world => world.commit && !world.commit.ran, run: world => world.commit.throw() },
  attach: {
    when: (world, form) => form === mood && visible(world) && !viewOf(world.session.getState()).locked && !world.rules.view(world.session.getState().row).photo,
    run(world, form) {
      const { session, photos } = world;
      void photos.add("file").then(backupId => {
        session.change({ photo: { backupId, savedOn: "" } });
        if (session.getState().direct) return;
        const shown = world.rules.view(session.getState().row);
        [world.want, world.unsure] = [form.content(shown), false];
      });
    },
  },
  photoFails: { when: (world, form) => form === mood, run: world => { world.library.fail = world.library.fail ? "" : "PHOTO_LOCAL_FULL"; } },
  // The Today page removes photos; the panel covers it while open.
  removePhotos: {
    when: world => !world.panel && !world.commit && !world.keeping && world.library.rows.length > 0,
    run(world) {
      world.library.rows = [];
      world.unsure = true;
    },
  },
  stall: { when: (world, form) => Boolean(form.looksUp), run: world => { world.stalled = !world.stalled; } },
  checked: { when: world => world.checks.length > 0, run: world => world.checks.shift()() },
  pause: { when: world => world.timers.length > 0, run: world => pass(world, 500) },
  wait: { when: world => world.timers.length > 0, run: world => pass(world, 10_000) },
};

async function step(world, form, name) {
  const before = world.session.getState();
  ACTIONS[name].run(world, form);
  await settle();
  const state = world.session.getState();
  const view = viewOf(state);
  form.after?.(world);
  assert.equal(state.phase === "saving", world.commit !== null || world.keeping, "saving lasts exactly as long as the write");
  assert.equal(world.violation, "");
  const unbooked = world.library.rows.filter(row => !world.booked.has(row.backupId) && !world.excused.has(row.backupId));
  assert.ok(unbooked.length <= 1, "never a second photo beside one not submitted yet");
  assert.ok(world.toasts.filter(item => item === "write").length >= world.mustTell, "a draft write that failed or hangs is told");
  if (["ok", "fail", "checked"].includes(name) && (before.phase === "unread" || before.phase === "editing" && before.direct)) {
    assert.equal(state, before, "a late answer does not move a form that gave up");
  }
  if (name === "wait") {
    assert.notEqual(state.phase, "reading", "a read that does not answer is given up");
    if (state.phase === "saving") assert.equal(view.saving, "slow");
  }
  const opened = state.phase === "editing" && (before.phase === "reading" || ["open", "openPast", "retry"].includes(name));
  form.checkSettled?.(world, opened);
  // What only memory has is there at once, within the step that opens.
  if (opened) {
    const shown = world.rules.view(state.row);
    if (form === mood && !state.direct && state.row.values.photo) {
      const stored = world.library.rows.find(row => row.backupId === state.row.values.photo.backupId);
      // A stored photo locks the draft to its day; one that is not stored is not said to be.
      assert.deepEqual([shown.dateLocked, state.row.values.photo.savedOn], [Boolean(stored), stored ? shown.date : ""]);
      if (stored) assert.equal(shown.date, stored.date);
    }
    world.picked = Boolean(state.restored) && "date" in state.row.values;
    // The one row with nothing left that shows: the photo it was is to be chosen again.
    if (state.restored) assert.ok(shown.photoLost || !form.booked(world, state.row), "a booked draft does not come back");
    assert.ok(!state.direct, "a direct input never comes back");
    if (!world.unsure) {
      if (world.want) assert.deepEqual(form.content(shown), world.want, "what was on screen is still there");
      else {
        assert.ok(!state.restored && form.empty(shown, world), "nothing is left over");
        assert.equal(shown.date, world.brought || world.today, "an untouched panel shows today or the day brought");
      }
      // Shown from memory, it is written again.
      const onDisk = world.disk && world.rules.holds(world.disk) && !form.booked(world, world.disk) ? form.content(world.rules.view(world.disk)) : null;
      if (JSON.stringify(onDisk) !== JSON.stringify(world.want)) assert.ok(world.io.some(item => item.kind !== "read"), "what only memory has is being stored again");
    }
  }
}

// After any sequence: let everything answer, close and open (the draft must be there), then start the app afresh and
// open again: it must still be there, and the form usable.
async function finish(world, form) {
  world.stalled = false;
  world.library.fail = "";
  const rest = async () => {
    for (let i = 0; world.io.length || world.commit || world.checks.length; i += 1) {
      assert.ok(i < 20, "it comes to rest");
      if (world.commit) await step(world, form, world.commit.ran ? "answer" : "land");
      else if (world.checks.length) await step(world, form, "checked");
      else await step(world, form, "ok");
    }
  };
  await rest();
  assert.ok(["editing", "closed", "unread"].includes(world.session.getState().phase));
  if (world.panel) await step(world, form, "close");
  await step(world, form, "open");
  await rest();
  await step(world, form, "kill");
  await step(world, form, "open");
  await rest();
  assert.equal(world.session.getState().phase, "editing");
}

async function play(form, names) {
  const world = makeWorld(form);
  for (const name of names) {
    if (!ACTIONS[name].when(world, form)) return { world, skipped: true };
    await step(world, form, name);
  }
  return { world };
}

// played: given what can follow these steps; false says they end in a state already wound up.
async function fails(form, names, played) {
  try {
    const { world, skipped } = await play(form, names);
    if (skipped) return null;
    if (played?.(Object.keys(ACTIONS).filter(key => ACTIONS[key].when(world, form)), world) !== false) await finish(world, form);
    return null;
  } catch (error) {
    return error;
  }
}

// Everything that decides what a world can do next. Numbers the test made up (ids, amounts, notes) count only by which
// are equal; a pending answer or timer is told apart by whether the session still waits for it.
function fingerprint(world) {
  const state = world.session.getState();
  const newest = (list, same) => list.map((item, i) => [...same(item), !list.slice(i + 1).some(later => String(same(later)) === String(same(item)))]);
  const names = new Map();
  return JSON.stringify([
    state, world.today, world.brought, world.panel, world.stalled, world.picked, world.want, world.unsure, world.unseen, world.disk ?? null, world.logs,
    // A text no longer on record never comes back to it (others write new ones), and what changed since the press
    // is read only while that write is under way.
    [...world.saw].map(item => JSON.parse(item)).filter(([date, key, text]) => world.logs[date]?.[key === "reason" ? "moodReason" : key] === text),
    world.commit && [...world.changedSince].map(item => item.split(" ")),
    [...world.settled].sort(),
    world.ledger.transactions.map(entry => [entry.id, String(Math.abs(entry.amountMinor) / 100), entry.date]),
    newest(world.io, item => [item.kind]), world.io.map(item => [item.typed, Boolean(item.told), Math.min(world.clock - item.at, SLOW_WRITE_MS)]),
    newest(world.timers, timer => [timer.at - world.clock]), world.checks.length, world.commit && [world.commit.ran, world.commit.landed],
    world.commit && [world.sent.shown, world.wasDirect], world.mustTell > world.toasts.filter(item => item === "write").length,
    world.library.fail, world.library.rows.map(row => [row.backupId, row.date]), [...world.booked], [...world.excused], world.keeping,
  ]).replace(/"(?:(?:id|[nre])?\d+|capture-[a-z0-9-]+)"/g, found => {
    if (!names.has(found)) names.set(found, `"#${names.size}"`);
    return names.get(found);
  });
}

// Shortest first, so the first failure is a shortest one. A state seen before is not gone on from again: it was reached
// with at least as many steps left. A note is to the session what an amount is: left to the random sequences.
async function exhaust(form, depth) {
  let runs = 0;
  let level = [{ names: [], next: ["open", "openPast", "midnight"] }];
  const seen = new Set();
  for (let length = 1; length <= depth; length += 1) {
    const longer = [];
    for (const { names, next } of level) {
      for (const name of next) {
        // Going back takes a draft opened twice, more than five steps: the paths and the random sequences do it.
        if (name === "note" || name === "elsewhereBack") continue;
        const sequence = { names: [...names, name] };
        let fresh = false;
        const error = await fails(form, sequence.names, (following, world) => {
          const print = fingerprint(world);
          fresh = !seen.has(print);
          seen.add(print);
          sequence.next = following;
          return fresh;
        });
        runs += 1;
        if (error) assert.fail(`${form.name}: ${sequence.names.join(" > ")}: ${error.message}`);
        if (fresh) longer.push(sequence);
      }
    }
    level = longer;
  }
  return { runs, states: seen.size };
}

async function random(form, rounds, length, seed) {
  let at = seed;
  const pick = list => list[(at = (at * 48271) % 2147483647) % list.length];
  for (let round = 0; round < rounds; round += 1) {
    const world = makeWorld(form);
    const names = [];
    try {
      while (names.length < length) {
        const name = pick(Object.keys(ACTIONS).filter(key => ACTIONS[key].when(world, form)));
        names.push(name);
        await step(world, form, name);
      }
      await finish(world, form);
    } catch (error) {
      // Cut what is not needed for the failure.
      let shortest = names, last = error;
      for (let i = shortest.length - 1; i >= 0; i -= 1) {
        const less = shortest.filter((_, index) => index !== i);
        const still = await fails(form, less);
        if (still) [shortest, last] = [less, still];
      }
      assert.fail(`${form.name}: ${shortest.join(" > ")}: ${last.message}`);
    }
  }
}

// Longer paths that five steps do not reach, one per problem of the plan's table.
const PATHS = [
  "open ok date close ok open ok", // only a past date picked
  "open ok pickToday close ok midnight open ok", // today picked by hand, opened the next day
  "open ok type close ok open pause type ok", // nothing is typed before the draft is read
  "open ok type save throw ok close open ok",
  "open ok type save land answer open ok", // closed at once; the removal is not waited for
  "open fail retry pause type ok type",
  "open ok option close ok open ok",
  "open ok close midnight open ok",
  "open ok type ok save land kill open ok", // booked, the draft not removed yet
  "open fail direct type save land answer open ok", // the older draft stays
  "open ok type save wait close open land answer",
  "open ok type ok close open fail direct type save throw close open close open ok",
  "open ok type ok close stall open ok wait checked stall retry ok", // the look-up hangs: given up, nothing removed
  "open ok type fail close open ok", // the draft was not stored: memory is shown and stored again
  "open ok type save close answer open ok", // the write never answered and the save failed
  "open ok type fail save close answer open ok type fail close open ok", // a full disk: neither was stored
  "open fail direct type save close answer open ok", // a refused direct entry closed during the write: gone
  "open fail direct type save close open throw type", // back before the answer: its content is still there
  // A stored draft, then a direct entry the disk refuses: until that row is read it stays as it is, then it shows.
  "open ok type ok close open fail direct type save throw clear close open ok type",
  "open ok type ok close open fail direct type save throw close open ok type",
  "open ok type ok close open fail direct type save close throw open ok type",
  // A draft only memory has, its look-up hangs, a direct entry is saved: the draft is still that one.
  "open ok type ok type fail close stall open wait direct type save land answer stall open ok",
];

// Mood and habits: the day is written elsewhere, and the date moves.
const DAY_PATHS = [
  "open ok tick type elsewhereTap close ok open ok",
  "open ok type write elsewhereTap save land answer open ok",
  "open ok write elsewhereText save confirm save land answer open ok",
  "open ok write elsewhereText close ok kill open ok",
  "open ok write date elsewhereText confirm save land answer open ok",
  "open ok date elsewhereText today write date confirm save land answer open ok", // the new day has a text already
  "open ok type tick date close ok open ok",
  "open ok type tick date elsewhereTap today save open ok",
  "open ok type save elsewhereTap land answer open ok", // written between the press and the write
  "open ok write save elsewhereText land answer confirm save land answer open ok", // refused, agreed to, saved
  "open ok tick elsewhereTap save open ok", // the same already: nothing is sent
  "open ok tick elsewhereTap tick save land answer open ok", // and ticked off again afterwards
  // Opened and only looked at, then the other place goes back to what it had.
  "open ok type write close ok elsewhereTap open ok close ok elsewhereBack open ok save land answer open ok",
  "open ok tick write close ok elsewhereTap open ok close ok elsewhereBack kill open ok save land answer open ok",
];

// Mood: a photo goes along; each "save" with one first puts the draft on disk (the "ok" after it).
const PHOTO_PATHS = [
  "open ok attach ok type ok save ok land answer open ok",
  "open ok attach ok save ok open ok", // a photo alone
  "open ok attach ok type ok save ok answer kill open ok save land answer open ok", // stored, the record refused, killed
  "open ok attach ok type ok save ok throw date ok close open ok kill open ok save land answer open ok",
  "open ok attach ok photoFails save ok close open ok photoFails save ok open ok",
  "open ok attach ok type ok save ok answer close removePhotos open ok kill open ok",
  "open ok attach ok kill open ok ok attach ok save ok open ok", // never stored: chosen again
  "open ok attach ok date ok save ok open ok",
  "open ok attach ok save kill open ok", // killed before the photo went to the day
  "open ok attach ok type ok save ok land kill open ok save ok open ok", // booked, the draft not removed yet
  "open fail direct attach type save land answer open ok",
  "open fail direct attach save open ok",
];

for (const form of [money, mood]) {
  test(`${form.name}: the paths of the problem table`, async () => {
    for (const path of form === mood ? [...PATHS, ...DAY_PATHS, ...PHOTO_PATHS] : PATHS) {
      const names = path.split(" ");
      if (names.includes("option") && form !== money || names.includes("stall") && !form.looksUp) continue;
      const error = await fails(form, names);
      assert.equal(error?.message, undefined, path);
      assert.ok(!(await play(form, names)).skipped, path);
    }
  });
  test(`${form.name}: every sequence of up to five steps keeps the draft rules`, async () => {
    const { runs, states } = await exhaust(form, 5);
    console.log(`# ${form.name}: ${runs} sequences, ${states} states`);
  });
  test(`${form.name}: 150 random sequences of 40 steps keep them too`, () => random(form, 150, 40, 20261231));
}

test("waiting is told: the panel shows after 400 ms, gives up after 5 s, and names a slow save and a silent write", () => {
  const timers = [];
  const told = [];
  const rows = { read: new Promise(() => {}), put: new Promise(() => {}) };
  const session = createDraftSession({
    form: "money",
    rules: money.rules({ today: DAY, count: 0, ledger: BOOK }),
    store: { read: () => rows.read, put: () => rows.put, remove: () => rows.put },
    on: { writeFailed: () => told.push("write"), failed() {}, saved() {} },
    timers: { setTimeout: (run, ms) => timers.push({ run, ms }) && timers.length, clearTimeout: id => { if (id) timers[id - 1].run = () => {}; } },
  });
  const fire = ms => timers.filter(timer => timer.ms === ms).forEach(timer => timer.run());
  session.open();
  assert.equal(viewOf(session.getState()).shown, false);
  assert.deepEqual(timers.map(timer => timer.ms), [400, 5000]);
  fire(400);
  assert.deepEqual([viewOf(session.getState()).shown, viewOf(session.getState()).locked], [true, true]);
  fire(5000);
  assert.equal(session.getState().phase, "unread");
  session.direct();
  session.change({ expression: "1" });
  assert.equal(timers.length, 2, "a direct entry writes nothing");
  session.close();
  session.open();
  assert.equal(session.getState().phase, "reading", "and is read anew the next time");
});

test("a silent write and a slow save are named", () => {
  const timers = [];
  const told = [];
  const world = { today: DAY, count: 0, ledger: BOOK, submit: () => new Promise(() => {}) };
  const session = createDraftSession({
    form: "money",
    rules: money.rules(world),
    store: { read: () => Promise.resolve(undefined), put: () => new Promise(() => {}), remove: () => new Promise(() => {}) },
    on: { writeFailed: () => told.push("write"), failed() {}, saved() {} },
    timers: { setTimeout: (run, ms) => timers.push({ run, ms }), clearTimeout: () => {} },
  });
  session.open();
  return settle().then(() => {
    session.change({ expression: "1" });
    timers.find(timer => timer.ms === 3000).run();
    assert.deepEqual(told, ["write"]);
    void session.save();
    timers.find(timer => timer.ms === 1000).run();
    assert.equal(viewOf(session.getState()).saving, "slow");
  });
});

test("a direct entry that was not saved stays on screen, and is gone once closed", async () => {
  const failed = [];
  const session = createDraftSession({
    form: "money",
    rules: { ...money.rules({ today: DAY, count: 0, ledger: BOOK }), commit: async () => ({ ok: false, error: "save" }) },
    store: { read: () => Promise.reject(new Error("read")), put: async () => true, remove: async () => true },
    on: { writeFailed() {}, failed: (error, direct) => failed.push([error, direct]), saved() {} },
  });
  session.open();
  await settle();
  session.direct();
  session.change({ expression: "1" });
  await session.save();
  assert.deepEqual(failed, [["save", true]]);
  assert.deepEqual([session.getState().phase, session.getState().row.values.expression], ["editing", "1"]);
  session.close();
  session.open();
  await settle();
  assert.equal(session.getState().phase, "unread", "read from storage again");
});
