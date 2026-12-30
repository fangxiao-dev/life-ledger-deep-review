// S-first-run. R29: the commit entry waits for the disk, takes back only its own change, and runs a change once.
// Runs on the Android product with ui/android/submit.js added to the page (no screen uses it yet).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";
import { serve } from "./helpers/static-server.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";

const skip = !hasPlaywright;
let server, browser, script;

before(async () => {
  if (skip) return;
  await assertAndroidDistFresh();
  script = (await build({ entryPoints: [fileURLToPath(new URL("../ui/android/submit.js", import.meta.url))], bundle: true, write: false, format: "iife", globalName: "Commit" })).outputFiles[0].text;
  server = await serve(androidDist);
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  browser = await chromium.launch({ headless: true, channel: "chromium" });
});
after(async () => {
  await browser?.close();
  server?.close();
});

// window.__fail = n: the next n record writes abort their IndexedDB transaction.
function failingDisk() {
  window.__fail = 0;
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (window.__fail > 0) { window.__fail -= 1; this.transaction.abort(); return undefined; }
    return put.apply(this, args);
  };
}

// No IndexedDB; window.__full = true fills localStorage for the records.
function smallDisk() {
  Object.defineProperty(window, "indexedDB", { value: undefined });
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (window.__full && key === "life-ledger-v1") throw new DOMException("full", "QuotaExceededError");
    return setItem.call(this, key, value);
  };
}

async function onApp(run, disk = failingDisk) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  try {
    await context.route(url => url.hostname !== "127.0.0.1", route => route.fulfill({ contentType: "text/css", body: "" }));
    await context.addInitScript(disk);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const load = async () => {
      await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
      await page.addScriptTag({ content: script });
      await page.evaluate(() => {
        window.records = () => window.LifeLedgerCore.store.getState();
        // What is on disk, read past the app's own memory.
        window.disk = () => new Promise((resolve, reject) => {
          if (window.LifeLedgerStateStore.backend === "localStorage") return resolve(JSON.parse(localStorage.getItem("life-ledger-v1")));
          const open = indexedDB.open("life-ledger-store");
          open.onsuccess = () => {
            const get = open.result.transaction("kv").objectStore("kv").get("life-ledger-v1");
            get.onsuccess = () => { open.result.close(); resolve(JSON.parse(get.result)); };
            get.onerror = () => reject(get.error);
          };
        });
        window.ids = list => list.map(habit => habit.id);
        window.unstamped = value => ({ ...value, meta: { ...value.meta, updatedAt: 0 } });
        const habit = id => ({ id, name: `习惯 ${id}`, icon: "target", color: "sage", active: true, versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", scheduleTime: "", periodTarget: null, countsTowardDaily: true, effectiveDate: "2026-01-01" }] });
        window.habit = habit;
      });
    };
    await page.goto(server.url, { waitUntil: "load" });
    await load();
    await page.evaluate(async () => {
      window.LifeLedgerData.update(data => { data.habits = ["a", "b", "c"].map(window.habit); });
      await window.LifeLedgerStateStore.flush();
    });
    await run(page, async () => { await page.reload({ waitUntil: "load" }); await load(); });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

const CHANGES = {
  add: ["a", "b", "c", "d"],
  delete: ["a", "c"],
  reorder: ["c", "a", "b"],
};
const APPLY = `({
  add: data => { data.habits.push(window.habit("d")); },
  delete: data => { data.habits.splice(1, 1); },
  reorder: data => { data.habits.unshift(data.habits.pop()); },
})`;

for (const [name, expected] of Object.entries(CHANGES)) {
  test(`R29 ${name}: resolves only once the disk has it; a failed write is taken back`, { skip }, () => onApp(async (page, reload) => {
    const failed = await page.evaluate(async ([apply, name]) => {
      const change = eval(apply)[name];
      const before = window.unstamped(structuredClone(window.records()));
      let repaints = 0;
      window.LifeLedgerData.subscribe(() => repaints++);
      window.__fail = 1;
      const result = await window.Commit.submit(name, change);
      // flush() retries whatever is still queued: it must be the reverted copy, not the failed one.
      await window.LifeLedgerStateStore.flush();
      return { ok: result.ok, error: Boolean(result.error), repaints, before, memory: window.unstamped(window.records()), disk: window.unstamped(await window.disk()) };
    }, [APPLY, name]);
    assert.deepEqual([failed.ok, failed.error], [false, true]);
    assert.deepEqual(failed.memory, failed.before);
    assert.deepEqual(failed.disk, failed.before, "the reverted copy replaced the queued one");
    assert.equal(failed.repaints, 2, "views repaint for the change and again for taking it back");

    // A later ordinary save and a reload bring nothing back.
    await page.evaluate(async () => {
      window.LifeLedgerData.update(data => { data.reviews["2026-01"] = "条目 1"; });
      await window.LifeLedgerStateStore.flush();
    });
    await reload();
    assert.deepEqual(await page.evaluate(() => window.ids(window.records().habits)), ["a", "b", "c"]);

    const saved = await page.evaluate(async ([apply, name]) => {
      const result = await window.Commit.submit(name, eval(apply)[name]);
      return { result, disk: window.ids((await window.disk()).habits) };
    }, [APPLY, name]);
    assert.deepEqual(saved, { result: { ok: true }, disk: expected });
  }));
}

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
}, smallDisk));
