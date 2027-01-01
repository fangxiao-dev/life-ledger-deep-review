// submit() with a store whose save() also writes update times into the records.
import test from "node:test";
import assert from "node:assert/strict";
import { submit } from "../ui/android/submit.js";

const clone = value => structuredClone(value);

// save() notes in `times` which parts changed since the records were last saved or replaced.
function fakeStore() {
  let state = { habits: [], note: "", mood: "", meta: {} };
  let seen = clone(state), disk = null;
  const fake = {
    clock: 100,
    full: false,
    meanwhile: null, // runs while a write is being waited for
    subscriber: null, // runs inside the next save(), as its listeners do
    discarded: false,
    getState: () => state,
    replaceState(next) { state = next; seen = clone(next); },
    save() {
      for (const key of ["habits", "note", "mood"]) {
        if (JSON.stringify(state[key]) !== JSON.stringify(seen[key])) state.times = { ...state.times, [key]: fake.clock };
      }
      seen = clone(state);
      const saved = !fake.full;
      if (saved) disk = JSON.stringify(state);
      const run = fake.subscriber;
      fake.subscriber = null;
      run?.();
      return saved;
    },
    notify() {},
    async discardRecord() { fake.discarded = true; disk = null; },
    stateStorage: {
      getItem: () => disk,
      async flush() {
        await null;
        const run = fake.meanwhile;
        fake.meanwhile = null;
        run?.();
        return null;
      },
    },
  };
  globalThis.LifeLedgerCore = { store: fake, config: { cloneData: clone, STORAGE_KEY: "life-ledger-v1" } };
  return fake;
}

test("a first record that does not fit leaves no record and no time behind", async () => {
  const store = fakeStore();
  store.full = true;
  assert.equal((await submit("first", data => { data.note = "条目"; })).ok, false);
  assert.equal(store.stateStorage.getItem(), null, "still a new user");
  assert.deepEqual([store.getState().note, store.getState().times], ["", undefined]);
});

test("a later edit that fails takes back the text and its time", async () => {
  const store = fakeStore();
  assert.equal((await submit("one", data => { data.note = "条目 1"; })).ok, true);
  store.clock = 110;
  store.full = true;
  assert.equal((await submit("two", data => { data.note = "条目 2"; })).ok, false);
  assert.deepEqual([store.getState().note, store.getState().times], ["条目 1", { note: 100 }]);
});

test("an edit made elsewhere while the failed write was waiting stays, with its time", async () => {
  const store = fakeStore();
  await submit("one", data => { data.note = "条目 1"; });
  store.clock = 110;
  store.full = true;
  store.meanwhile = () => { store.clock = 120; store.getState().mood = "别处"; store.save(); };
  assert.equal((await submit("two", data => { data.note = "条目 2"; })).ok, false);
  const { note, mood, times } = store.getState();
  assert.deepEqual([note, mood, times], ["条目 1", "别处", { note: 100, mood: 120 }]);
});

test("what a subscriber writes during a failing save() stays, and the first record is not removed", async () => {
  const store = fakeStore();
  store.full = true;
  store.subscriber = () => { store.getState().mood = "别处"; store.save(); };
  assert.equal((await submit("first", data => { data.note = "条目"; })).ok, false);
  const { note, mood } = store.getState();
  assert.deepEqual([note, mood, store.discarded], ["", "别处", false]);
});
