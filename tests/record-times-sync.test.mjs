// A merge decides the content as it always did and then picks each record's time (core/sync.js, core/cloud.js). The
// devices' records are made with the store's own update(); the cloud is a stubbed fetch.
import test from "node:test";
import assert from "node:assert/strict";
import * as old from "./fixtures/sync-merge-2.3.10.mjs";

const memory = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
};
globalThis.localStorage = memory();
globalThis.sessionStorage = memory();
globalThis.location = { search: "?mode=cloudflare" };
let minute = 1;
Date.now = () => minute * 60_000;

await import("../core/ledger-core.js");
const ledger = globalThis.LifeLedgerLedger;
const store = await import("../core/store.js");
const cloud = await import("../core/cloud.js");
const sync = await import("../core/sync.js");
const { timeOf } = await import("../core/times.js");

const clone = value => JSON.parse(JSON.stringify(value));
const D = "2026-12-31";
const noteTime = records => timeOf(records, ["logs", "2026-12", "-31", "note"]);
const tickTime = records => timeOf(records, ["done", "walk", "2026-12", "-31"]);
const habit = { id: "walk", name: "Walk", color: "a", versions: [{ effectiveDate: "2026-01-01", target: 1 }] };
// A copy of `records` after a change the user made at minute `when` (which also dates the whole copy).
function on(records, when, change) {
  minute = when;
  store.replaceState(clone(records));
  store.update(change);
  cloud.runtime.clearPendingPushTimer();
  return clone(store.getState());
}
const start = () => on({ habits: [clone(habit)], logs: {}, meta: {} }, 1, s => { s.logs[D] = { completed: ["walk"], note: "x" }; });
const note = text => s => { s.logs[D] = { ...s.logs[D], note: text }; };
const check = on_ => s => { s.logs[D] = { ...s.logs[D], completed: on_ ? ["walk"] : [] }; };

// Both orders of the two devices: the content is what 2.3.10 would keep, and both get the same times.
function merge(base, a, b) {
  const results = [[a, b], [b, a]].map(([local, remote]) => {
    const merged = sync.mergeCloudStates(base && clone(base), clone(local), clone(remote));
    const today = old.mergeCloudStates(sync.withoutTimes(base), sync.withoutTimes(local), sync.withoutTimes(remote));
    assert.equal(JSON.stringify(sync.withoutTimes(merged)), JSON.stringify(today), "content as before");
    return merged;
  });
  assert.equal(JSON.stringify(results[0].times), JSON.stringify(results[1].times), "the same times on both devices");
  return results[0];
}

test("the same check-in cancelled on two devices keeps the later cancel", () => {
  const base = start();
  const a = on(on(base, 600, check(false)), 720, note("a's note")), b = on(base, 660, check(false));
  const merged = merge(base, a, b);
  assert.deepEqual(merged.logs[D].completed, []);
  assert.equal(tickTime(merged), 660);
  assert.equal(noteTime(merged), 720);
});

test("a clash keeps the content it always kept, with that content's own time", () => {
  const base = start();
  // The phone wrote first, and its whole copy is the one saved later.
  const phone = on(on(base, 600, note("phone")), 900, s => { s.prefs = { a: 1 }; }), web = on(base, 630, note("web"));
  const merged = merge(base, phone, web);
  assert.equal(merged.logs[D].note, "phone");
  assert.equal(noteTime(merged), 600);
});

test("cancelled on one device, cancelled and ticked again on the other: the time of the cancel that is kept", () => {
  const base = start();
  const a = on(base, 50, check(false)), b = on(on(base, 60, check(false)), 80, check(true));
  const merged = merge(base, a, b);
  assert.deepEqual(merged.logs[D].completed, []);
  assert.equal(tickTime(merged), 50);
});

test("a device that is not updated changes a text and leaves the old time: unknown", () => {
  const base = on(start(), 600, note("A"));
  const oldApp = clone(base);
  oldApp.logs[D].note = "B";
  oldApp.meta.updatedAt = 620 * 60_000;
  for (const from of [base, undefined]) {
    const merged = merge(from, base, oldApp);
    assert.equal(merged.logs[D].note, "B");
    assert.equal(noteTime(merged), undefined);
  }
});

test("two changes to one habit that are both kept have no time until the next change", () => {
  const base = start();
  const a = on(base, 600, s => { s.habits[0].name = "Run"; }), b = on(base, 660, s => { s.habits[0].color = "b"; });
  const merged = merge(base, a, b);
  assert.deepEqual([merged.habits[0].name, merged.habits[0].color], ["Run", "b"]);
  assert.equal(timeOf(merged, ["habits", "walk"]), undefined);
});

test("the same content on both devices takes the later time that fits, also when one copy is returned early", () => {
  const base = start();
  const a = on(base, 600, note("same")), b = on(base, 660, note("same"));
  assert.equal(noteTime(merge(base, a, b)), 660);
  // Nothing but the times differs from the baseline: the early returns.
  assert.equal(noteTime(merge(a, a, b)), 660);
  assert.equal(noteTime(merge(b, a, b)), 660);
  assert.equal(noteTime(merge(undefined, a, b)), 660);
});

test("a copy that already says it all is returned as it is, so nothing is written or uploaded again", () => {
  const base = start();
  const newer = on(on(base, 600, note("new")), 610, check(false));
  const here = clone(base);
  assert.equal(sync.mergeCloudStates(clone(base), here, newer), newer);
  assert.equal(sync.mergeCloudStates(clone(base), newer, here), newer);
  assert.equal(sync.mergeCloudStates(undefined, newer, clone(newer)), newer);
  assert.equal(sync.mergeCloudStates(base, null, newer), newer);
  assert.equal(sync.mergeCloudStates(base, newer, undefined), newer);
});

test("the conflict copy that can be downloaded carries no times", () => {
  const losing = start();
  const plan = sync.planCloudStateConflict({ losingState: losing, storage: memory(), conflictBody: { revision: 2, payload: clone(losing) },
    encodePreferences: () => undefined, cloneDataFn: clone, seed: {}, base: undefined });
  assert.equal(plan.record.backup.data.times, undefined);
  assert.ok(losing.times, "the records themselves keep them");
  assert.equal(tickTime(plan.adoptedState), 1);
});

const server = replies => {
  const sent = [];
  globalThis.fetch = async (url, options = {}) => {
    if (options.body) sent.push(JSON.parse(options.body).payload);
    const reply = replies.shift();
    assert.ok(reply, "one request too many");
    return { status: reply.status || 200, ok: !reply.status, json: async () => clone(reply.body) };
  };
  return sent;
};
const pull = async () => { assert.equal((await cloud.pull()).outcome, "loaded"); cloud.runtime.clearPendingPushTimer(); };

test("a downloaded copy is merged and its times are kept, also those of a ledger that is tidied on arrival", async () => {
  // As Money holds a ledger once opened.
  const base = on(start(), 2, s => { s.ledger = ledger.normalize(ledger.normalize(null, { lang: "en" }), { lang: "en" }); });
  const here = on(base, 600, check(false));
  const other = on(on(base, 660, note("other")), 670, s => { s.ledger = clone(s.ledger); s.ledger.accounts[0].name = "Renamed"; });
  cloud.writeSyncBase(JSON.stringify(base));
  store.replaceState(here);
  server([{ body: { revision: 2, payload: other } }]);
  await pull();
  assert.equal(tickTime(store.getState()), 600);
  assert.equal(noteTime(store.getState()), 660);
  assert.equal(timeOf(store.getState(), ["ledger", "accounts", base.ledger.accounts[0].id]), 670);
  assert.equal(globalThis.localStorage.getItem("life-ledger-v1"), JSON.stringify(store.getState()));
});

test("an upload that conflicts keeps this device's content and the later time of the same content", async () => {
  const base = start();
  const here = on(on(base, 600, check(false)), 720, note("here")), other = on(base, 660, check(false));
  store.replaceState(clone(base));
  server([{ body: { revision: 2, payload: base } }]);
  await pull();
  cloud.writeSyncBase(JSON.stringify(base));
  store.replaceState(clone(here));
  const sent = server([{ status: 409, body: { revision: 3, payload: other } }, { body: { revision: 4 } }]);
  // Ticked and cancelled again while the conflict copy is being written, by a clock set back a little.
  globalThis.localStorage.flush = async () => {
    delete globalThis.localStorage.flush;
    minute = 640;
    store.update(check(true));
    minute = 650;
    store.update(check(false));
    cloud.runtime.clearPendingPushTimer();
  };
  assert.equal(await cloud.push({ force: true }), true);
  assert.deepEqual(store.getState().logs[D].completed, []);
  assert.equal(tickTime(store.getState()), 660);
  assert.equal(noteTime(store.getState()), 720);
  assert.equal(tickTime(sent.at(-1)), 660, "and that is what is uploaded");
});

test("a conflict that waited for the next download is merged the same way", async () => {
  const base = start();
  const here = on(on(base, 600, check(false)), 720, note("here")), other = on(base, 660, check(false));
  store.replaceState(clone(base));
  server([{ body: { revision: 4, payload: base } }]);
  await pull();
  cloud.writeSyncBase(JSON.stringify(base));
  store.replaceState(clone(here));
  server([{ status: 409, body: { revision: 5, payload: null } }]);
  assert.equal(await cloud.push({ force: true }), false);
  assert.ok(cloud.conflictBlocksAutoPush(), "the conflict is waiting");
  server([{ body: { revision: 5, payload: other } }]);
  await pull();
  assert.equal(tickTime(store.getState()), 660);
});
