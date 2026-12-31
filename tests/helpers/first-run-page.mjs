// Shared by the android-first-run-welcome*.browser.test.mjs files: the Android product in a fresh browser context.
import { after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hasPlaywright, playwrightRoot } from "../playwright-resolve.mjs";
import { serve } from "./static-server.mjs";
import { androidDist, assertAndroidDistFresh } from "./android-dist.mjs";

export const skip = !hasPlaywright;
let server, browser;
before(async () => {
  if (skip) return;
  await assertAndroidDistFresh();
  server = await serve(androidDist);
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  browser = await chromium.launch({ headless: true, channel: "chromium" });
});
after(() => {
  // Not awaited: see submit-page.mjs.
  void browser?.close();
  server?.close();
});

// Counts every write of the main record (both stores) across reloads, and lets a test fail or cut off one:
// sessionStorage "fail" = abort the next record write, "kill" = reload instead of writing it.
function probe() {
  const KEY = "life-ledger-v1";
  const note = what => sessionStorage.setItem("writes", `${sessionStorage.getItem("writes") || ""}${what};`);
  const take = flag => sessionStorage.getItem(flag) && (sessionStorage.removeItem(flag), true);
  for (const method of ["put", "delete"]) {
    const original = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...args) {
      if (args[method === "put" ? 1 : 0] !== KEY || this.transaction.db.name !== "life-ledger-store") return original.apply(this, args);
      note(method);
      if (method === "put" && take("fail")) { this.transaction.abort(); return undefined; }
      if (method === "put" && take("kill")) { this.transaction.abort(); location.reload(); return undefined; }
      return original.apply(this, args);
    };
  }
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (this === localStorage && key === KEY && !sessionStorage.getItem("presetting")) note("local");
    if (this === localStorage && key === "life-ledger-theme" && take("kill-preferences")) { location.reload(); throw new Error("killed"); }
    return setItem.call(this, key, value);
  };
}

// run(page, { errors, url, open }) on a phone page. record: the stored main record string before the first load;
// locale: the system language; init: extra init script.
// seed(page, arg): runs on an empty page of the same origin, before the app has ever started.
// The options may be a function, for values that exist only once the suite has started.
export async function onFirstRun(run, options = {}) {
  const { record, locale = "zh-CN", init, arg, seed, expectErrors = false, theme } = typeof options === "function" ? options() : options;
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, locale });
  try {
    await context.route(url => url.hostname !== "127.0.0.1", route => route.fulfill({ contentType: "text/css", body: "" }));
    if (record !== undefined) await context.addInitScript(raw => {
      if (sessionStorage.getItem("preset")) return;
      sessionStorage.setItem("preset", "1");
      localStorage.setItem("life-ledger-v1", raw);
    }, record);
    if (theme) await context.addInitScript(t => localStorage.setItem("life-ledger-theme", t), theme);
    await context.addInitScript(probe);
    if (init) await context.addInitScript(init, arg);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.on("dialog", dialog => dialog.accept());
    if (seed) {
      await page.route("**/seed-page", route => route.fulfill({ contentType: "text/html", body: "<p>seed</p>" }));
      await page.goto(`${server.url}/seed-page`);
      await page.evaluate(seed, arg);
    }
    // "commit": on the unreadable-record screen the start is held on purpose and goto never reports "load".
    await page.goto(server.url, { waitUntil: "commit" });
    await run(page, { errors, url: server.url, context });
    if (!expectErrors) assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

export const welcome = page => page.locator("main.welcome").waitFor();
export const appReady = page => page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
export const writes = page => page.evaluate(() => sessionStorage.getItem("writes") || "");
// The main record on disk, read past the app.
export const disk = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open("life-ledger-store");
  open.onupgradeneeded = () => open.result.createObjectStore("kv");
  open.onsuccess = () => {
    const get = open.result.transaction("kv").objectStore("kv").get("life-ledger-v1");
    get.onsuccess = () => { open.result.close(); resolve(get.result ?? localStorage.getItem("life-ledger-v1")); };
    get.onerror = () => reject(get.error);
  };
  open.onerror = () => reject(open.error);
}));
export const record = async page => JSON.parse(await disk(page));
