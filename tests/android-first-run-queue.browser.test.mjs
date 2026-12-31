// S-first-run. R29, continued: changes made meanwhile, a throwing change, one run per key, a full localStorage.
import test from "node:test";
import assert from "node:assert/strict";
import { onApp, skip, smallDisk, webDist } from "./helpers/submit-page.mjs";

test("R29: a change made elsewhere while waiting survives the revert, the later value wins", { skip }, () => onApp(async (page, reload) => {
  await page.evaluate(async () => {
    window.__fail = 1;
    const waiting = window.Commit.submit("rename", data => { data.habits[0].name = "本次"; data.habits[0].color = "coral"; data.habits[1].name = "本次"; });
    await null;
    await null;
    if (window.records().habits[0].name !== "本次") throw new Error("the change has not run yet");
    window.LifeLedgerData.update(data => { data.habits[1].name = "别处同一条"; data.habits[2].name = "别处另一条"; });
    if ((await waiting).ok) throw new Error("expected a failed write");
    await window.LifeLedgerStateStore.flush();
  });
  await reload();
  assert.deepEqual(await page.evaluate(() => window.records().habits.map(habit => [habit.name, habit.color])),
    [["习惯 a", "sage"], ["别处同一条", "sage"], ["别处另一条", "sage"]]);
}));

test("R29: a change that throws leaves nothing behind, and the queue goes on", { skip }, () => onApp(async page => {
  const out = await page.evaluate(async () => {
    const before = JSON.stringify(window.records());
    const bad = window.Commit.submit("bad", data => { data.habits.pop(); throw new Error("half way"); });
    const results = await bad;
    const same = JSON.stringify(window.records()) === before;
    const next = await window.Commit.submit("next", data => { data.habits.pop(); });
    return { ok: results.ok, message: results.error.message, same, next: next.ok, disk: window.ids((await window.disk()).habits) };
  });
  assert.deepEqual(out, { ok: false, message: "half way", same: true, next: true, disk: ["a", "b"] });
}));

test("R29: one key runs once until it answers; different keys run one after another", { skip }, () => onApp(async page => {
  const out = await page.evaluate(async () => {
    const log = [];
    const change = name => () => log.push(name);
    const first = window.Commit.submit("one", change("one"));
    const again = window.Commit.submit("one", change("one again"));
    // Registered before the second submit: "two" may only run once "one" has answered.
    first.then(() => log.push("one done"));
    const other = window.Commit.submit("two", change("two"));
    const same = first === again;
    await Promise.all([first, again, other]);
    await window.Commit.submit("one", change("one later"));
    return { same, log };
  });
  assert.deepEqual(out, { same: true, log: ["one", "one done", "two", "one later"] });
}));

test("R29: a full localStorage (flush answers null) is a failure and is taken back", { skip }, () => onApp(async (page, reload) => {
  const out = await page.evaluate(async () => {
    window.__full = true;
    const result = await window.Commit.submit("add", data => { data.habits.push(window.habit("d")); });
    const flushed = await window.LifeLedgerStateStore.flush();
    const memory = window.ids(window.records().habits);
    window.__full = false;
    window.LifeLedgerData.save();
    return { backend: window.LifeLedgerStateStore.backend, ok: result.ok, flushed, memory };
  });
  assert.deepEqual(out, { backend: "localStorage", ok: false, flushed: null, memory: ["a", "b", "c"] });
  await reload();
  assert.deepEqual(await page.evaluate(() => window.ids(window.records().habits)), ["a", "b", "c"]);
}, { disk: smallDisk, dist: webDist })); // the Android app stops without IndexedDB, so the Web build
