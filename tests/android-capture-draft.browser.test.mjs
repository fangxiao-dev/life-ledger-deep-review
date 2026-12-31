// The money draft on the device (contract capture-draft): it survives a kill, is read before the form shows, and goes
// when this device is cleared.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before } from "node:test";
import { pathToFileURL } from "node:url";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid } from "./helpers/android-page.mjs";
import { putDraft, readDraft } from "./helpers/android-drafts.mjs";
import { existingUser } from "./helpers/existing-user.mjs";
import { serve } from "./helpers/static-server.mjs";

const skip = !hasPlaywright;
before(async () => { if (!skip) await assertAndroidDistFresh(); });

const ready = page => page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && document.querySelector(".ll-android-nav .kit-add"));
const sheet = page => page.locator(".ll-money-sheet");
const plus = async page => { await page.locator(".ll-android-nav .kit-add").click(); await sheet(page).waitFor(); };
const amount = page => page.locator(".ll-money-number").textContent();
const note = page => page.locator("[data-money-note]");
const toast = (page, words) => page.getByText(words).first().waitFor();
const app = run => () => onAndroid(run, { init: nativeBridge });

// A browser of its own on a kept profile, so that it can be killed: closing it would let it write everything first.
async function launch(profile) {
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  const args = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"];
  if (process.platform === "linux") args.unshift("--no-sandbox");
  const child = spawn(chromium.executablePath(), args, { stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" });
  const endpoint = await new Promise((resolve, reject) => {
    let said = "";
    child.stderr.on("data", part => {
      said += part;
      const found = said.match(/DevTools listening on (ws:\/\/\S+)/);
      if (found) resolve(found[1]);
    });
    child.on("exit", () => reject(new Error(`the browser did not start:\n${said}`)));
  });
  const context = (await chromium.connectOverCDP(endpoint)).contexts()[0];
  await context.addInitScript(nativeBridge);
  await context.addInitScript(() => {
    localStorage.setItem("life-ledger-language", "zh");
    localStorage.setItem("life-ledger-language-preference-set", "true");
    localStorage.setItem("life-ledger-today-cards-onboarding-dismissed", "1");
  });
  await existingUser(context);
  return { child, context };
}
// Every process at once, as a force-stop does: nothing gets to flush.
async function kill(child) {
  const gone = new Promise(resolve => child.once("exit", resolve));
  if (process.platform === "win32") spawnSync("taskkill", ["/F", "/T", "/PID", String(child.pid)]);
  else process.kill(-child.pid, "SIGKILL");
  await gone;
  await new Promise(resolve => setTimeout(resolve, 500));
}

test("R10: what was typed survives the app being killed 300 ms later", { skip }, async () => {
  const profile = await mkdtemp(join(tmpdir(), "ll-kill-"));
  const server = await serve(androidDist); // one address for both runs: the same origin
  let run;
  const start = async () => {
    run = await launch(profile);
    const page = await run.context.newPage();
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto(server.url);
    await ready(page);
    await plus(page);
    return page;
  };
  try {
    let page = await start();
    await page.waitForTimeout(1000); // the start-up itself is on disk
    // Many writes in a row: the last one has to win.
    await page.keyboard.type("1234567");
    await note(page).fill("Notiz 1");
    await page.waitForTimeout(300);
    await kill(run.child);
    page = await start();
    assert.deepEqual([await amount(page), await note(page).inputValue()], ["1234567", "Notiz 1"]);
  } finally {
    if (run?.child.exitCode === null) await kill(run.child);
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
});

// Keeps the drafts' read transaction open while window.__holdRead is set.
const holdRead = () => {
  const get = IDBObjectStore.prototype.get;
  window.__holdRead = true;
  IDBObjectStore.prototype.get = function (...args) {
    const request = get.apply(this, args);
    const store = this;
    const keep = () => { if (window.__holdRead) store.count().onsuccess = keep; };
    if (this.name === "drafts") keep();
    return request;
  };
};
async function leaveDraft(page, keys) {
  await plus(page);
  await page.keyboard.type(keys);
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
}

test("the panel shows once the draft is read, never an empty form first", { skip }, app(async page => {
  await leaveDraft(page, "42");
  await page.evaluate(holdRead);
  await page.locator(".ll-android-nav .kit-add").click();
  await page.waitForTimeout(400);
  assert.equal(await sheet(page).count(), 0, "still reading");
  await page.evaluate(() => { window.__holdRead = false; });
  await sheet(page).waitFor();
  assert.equal(await amount(page), "42");
}));

// Opens the panel while the draft's read hangs: after the wait it is there, empty, with nothing said.
async function openWithoutDraft(page) {
  await leaveDraft(page, "42");
  await page.evaluate(holdRead);
  await plus(page);
  assert.deepEqual([await amount(page), await page.getByText("草稿没读出来").count()], ["0", 0]);
}
const answer = page => page.evaluate(() => { window.__holdRead = false; });
async function closeAndReopen(page) {
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
  await plus(page);
}

test("a draft that arrives late, the form untouched, is filled in and named", { skip }, app(async page => {
  await openWithoutDraft(page);
  await answer(page);
  await toast(page, "已填回");
  assert.equal(await amount(page), "42");
  assert.equal((await readDraft(page)).values.expression, "42");
}));

test("a draft that arrives late never covers what was typed meanwhile, and says it is not restored", { skip }, app(async page => {
  await openWithoutDraft(page);
  await page.keyboard.type("7");
  await answer(page);
  await toast(page, "没有恢复");
  assert.equal(await amount(page), "7");
  await closeAndReopen(page);
  assert.equal(await amount(page), "7");
}));

test("a change with nothing written does not remove the draft still being read", { skip }, app(async page => {
  await openWithoutDraft(page);
  // Picking the currency already chosen is a change that writes nothing.
  await page.getByRole("button", { name: /^币种 / }).click();
  await page.locator(".ll-picker-sheet .kit-row").filter({ hasText: "EUR" }).click();
  await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  await answer(page);
  await toast(page, "没有恢复");
  assert.equal((await readDraft(page)).values.expression, "42");
  await closeAndReopen(page);
  assert.equal(await amount(page), "42");
}));

test("a read that fails opens an empty form and says so", { skip }, app(async page => {
  await leaveDraft(page, "42");
  await page.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      if (this.name === "drafts") this.transaction.abort();
      return request;
    };
  });
  await plus(page);
  await toast(page, "草稿没读出来");
  assert.equal(await amount(page), "0");
}));

test("a draft that cannot be written says so", { skip }, app(async page => {
  await plus(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === "drafts") this.transaction.abort();
      return request;
    };
  });
  await page.keyboard.type("5");
  await toast(page, "草稿没能存下");
}));

test("clearing this device in Settings takes the drafts with it", { skip }, app(async page => {
  await leaveDraft(page, "8");
  await putDraft(page, "capture", { values: "other draft" });
  assert.ok(await readDraft(page));
  page.on("dialog", dialog => dialog.accept());
  await page.click(".ll-android-gear");
  await Promise.all([page.waitForEvent("load"), page.click("#settingsClearLocal")]);
  await page.locator("main.welcome").waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual([await readDraft(page), await readDraft(page, "capture")], [null, null]);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("life-ledger-android-draft")).length), 0);
}));

test("a clear that was cut off takes the drafts when it is finished", { skip }, app(async page => {
  await leaveDraft(page, "8");
  await page.evaluate(() => localStorage.setItem("life-ledger-local-edition", "wipe"));
  await page.reload();
  await page.waitForFunction(() => localStorage.getItem("life-ledger-local-edition") !== "wipe");
  await page.waitForTimeout(300);
  assert.equal(await readDraft(page), null);
}));

test("a date picked by hand is kept with nothing else typed", { skip }, app(async page => {
  await page.clock.setFixedTime(new Date("2027-03-25T12:00:00"));
  await plus(page);
  await page.getByRole("button", { name: /^日期 / }).click();
  await page.locator('.ll-picker-sheet [data-date="2027-03-20"]').click();
  await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
  await plus(page);
  assert.equal(await page.getByRole("button", { name: /^日期 / }).textContent(), "3月20日 ▾");
}));

test("a save that throws leaves the panel usable", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("5");
  await page.evaluate(() => {
    window.__add = window.LifeLedgerLedger.addTransaction;
    window.LifeLedgerLedger.addTransaction = () => { throw new Error("placeholder failure"); };
  });
  await page.locator("[data-money-save]").click();
  await page.locator(".ll-money-error").waitFor();
  assert.equal(await page.locator("[data-money-save]").isDisabled(), false);
  await page.evaluate(() => { window.LifeLedgerLedger.addTransaction = window.__add; });
  await page.locator("[data-money-save]").click();
  await sheet(page).waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.LifeLedgerData.read().ledger.transactions.length), 1);
}));

test("a closed panel does not read the ledger again on every change", { skip }, app(async page => {
  await page.evaluate(() => window.LifeLedgerData.update(data => { data.ledger = window.LifeLedgerLedger.normalize(data.ledger, { lang: "zh" }); }));
  const reads = () => page.evaluate(() => {
    const real = window.LifeLedgerLedger.normalize;
    let count = 0;
    window.LifeLedgerLedger.normalize = (...args) => { count += 1; return real(...args); };
    window.LifeLedgerData.update(data => { data.meta = { ...data.meta }; });
    window.LifeLedgerLedger.normalize = real;
    return count;
  });
  const untouched = await reads();
  await plus(page);
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
  assert.equal(await reads(), untouched);
}));

// Keeps the write of the records (not of a draft) unfinished while window.__hold is set.
const holdRecord = () => {
  const put = IDBObjectStore.prototype.put;
  window.__hold = true;
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args);
    const store = this;
    const keep = () => { if (window.__hold) store.get("none").onsuccess = keep; };
    if (this.name !== "drafts") keep();
    return request;
  };
};

test("a saved entry removes its own draft only, never one begun since", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("9");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(holdRecord);
  await page.locator("[data-money-save]").click();
  await page.waitForTimeout(300);
  const newer = { date: "2027-01-01", recordId: "newer", base: null, values: { expression: "1" } };
  await putDraft(page, "money", newer);
  await page.evaluate(() => { window.__hold = false; });
  await sheet(page).waitFor({ state: "detached" });
  assert.deepEqual(await readDraft(page), newer);
}));
