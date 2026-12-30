// Shared by the android-first-run*.browser.test.mjs files: the Android product with ui/android/submit.js added to the
// page (no screen uses it yet), one server and one browser per file.
import { after, before } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";
import { hasPlaywright, playwrightRoot } from "../playwright-resolve.mjs";
import { serve } from "./static-server.mjs";
import { androidDist, assertAndroidDistFresh } from "./android-dist.mjs";
import { existingUser } from "./existing-user.mjs";

export const skip = !hasPlaywright;
let server, browser, script;

before(async () => {
  if (skip) return;
  await assertAndroidDistFresh();
  script = (await build({ entryPoints: [fileURLToPath(new URL("../../ui/android/submit.js", import.meta.url))], bundle: true, write: false, format: "iife", globalName: "Commit" })).outputFiles[0].text;
  server = await serve(androidDist);
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  browser = await chromium.launch({ headless: true, channel: "chromium" });
});
after(() => {
  // Not awaited: the full Chromium can take over a minute to shut down on Windows. With --test-force-exit the file
  // ends at once and Playwright kills the browser on exit; without it Node still waits for the close.
  void browser?.close();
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
export function smallDisk() {
  Object.defineProperty(window, "indexedDB", { value: undefined });
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (window.__full && key === "life-ledger-v1") throw new DOMException("full", "QuotaExceededError");
    return setItem.call(this, key, value);
  };
}

export const webDist = fileURLToPath(new URL("../../public/", import.meta.url));

export async function onApp(run, { disk = failingDisk, dist } = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  try {
    await context.route(url => url.hostname !== "127.0.0.1", route => route.fulfill({ contentType: "text/css", body: "" }));
    await context.addInitScript(disk);
    await existingUser(context);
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
    const own = dist && await serve(dist);
    if (own) context.on("close", () => own.close());
    const url = own ? `${own.url}/index.html?mode=local` : server.url;
    await page.goto(url, { waitUntil: "load" });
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
