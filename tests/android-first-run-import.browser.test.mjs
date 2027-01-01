// S-first-run: "Import backup" on the second welcome screen (R3, R27, J12).
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { fixtures } from "../scripts/android-fixtures.mjs";
import { createBackup, importedPayload } from "../core/backup.js";
import { BACKUP_SCHEMA_VERSION } from "../core/config.js";
import { onFirstRun, skip, welcome, appReady, disk, record } from "./helpers/first-run-page.mjs";
import { oldStarterBackup, OLD_IDS } from "./helpers/starter-backup.mjs";
import { nativeBridge, toMoney } from "./helpers/android-page.mjs";

let files;
before(async () => {
  const d = new Date();
  files = await fixtures(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
});

const button = (page, name) => page.getByRole("button", { name });
const file = (name, contents) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(contents) });
const toScreen2 = async page => { await welcome(page); await button(page, "继续").click(); };
async function pick(page, name, contents) {
  const chooser = page.waitForEvent("filechooser");
  await button(page, "导入备份").click();
  await (await chooser).setFiles(file(name, contents));
}
const confirm = page => page.getByRole("alertdialog").locator("[data-kit=ok]").click();
const notice = (page, text) => page.getByRole("alert").filter({ hasText: text }).waitFor();
const photos = page => page.evaluate(() => new Promise(resolve => {
  const open = indexedDB.open("life-ledger-photos");
  open.onupgradeneeded = () => open.result.createObjectStore("photos", { keyPath: "id" }).createIndex("date", "date");
  open.onsuccess = () => {
    const count = open.result.transaction("photos").objectStore("photos").count();
    count.onsuccess = () => { open.result.close(); resolve(count.result); };
  };
}));
const counts = async page => {
  const stored = await record(page);
  return [stored.habits.length, stored.ledger.transactions.length, await photos(page)];
};
const keys = page => page.evaluate(() => Object.keys(localStorage).filter(key => key.includes("restore-safety")));
// The J2 backup with a theme of its own, to see when settings are applied.
const dark = () => JSON.stringify({ ...JSON.parse(files["j2-three-habits.json"]), preferences: { version: 1, values: { theme: "dark" } } });

test("R3: a truncated file and a cancelled confirmation stay on screen 2 and write nothing", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "cut.llmedia", files["j12-truncated.llmedia"]);
  await page.getByRole("alert").waitFor();
  assert.ok((await page.getByRole("alert").innerText()).length > 4, "says why");
  assert.equal(await page.getByRole("alertdialog").count(), 0);
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  await page.getByRole("alertdialog").locator("[data-kit=cancel]").click();
  await notice(page, "没有导入任何内容");
  await button(page, "开始使用").waitFor();
  assert.deepEqual([await disk(page), await photos(page)], [null, 0]);
}, { expectErrors: true }));

test("J12: a full backup with photos is previewed, confirmed and stays after a restart", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  const body = await page.getByRole("alertdialog").innerText();
  assert.match(body, /full\.llmedia/);
  assert.match(body, /3/, "the preview counts the habits");
  await confirm(page);
  await appReady(page);
  assert.deepEqual(await counts(page), [3, 5, 2]);
  assert.deepEqual(await keys(page), [], "nothing to undo, so no safety copy");
  await page.reload();
  await appReady(page);
  assert.equal(await page.locator("main.welcome").count(), 0);
  assert.deepEqual(await counts(page), [3, 5, 2]);
}));

test("R3: a month file with one habit gives exactly one habit", { skip }, () => onFirstRun(async page => {
  const full = JSON.parse(files["j2-three-habits.json"]).data;
  const month = createBackup("month", { state: { habits: full.habits.slice(0, 1), logs: {} }, storage: { getItem: () => null }, suffix: "" });
  await toScreen2(page);
  await pick(page, "month.json", JSON.stringify(month));
  await confirm(page);
  await appReady(page);
  assert.deepEqual((await record(page)).habits.map(habit => habit.id), [full.habits[0].id]);
}));

test("R3: when the record cannot be written, screen 2 stays, no setting is applied, and a retry adds no photo twice", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "dark.json", dark());
  await page.evaluate(() => sessionStorage.setItem("fail", "1"));
  await confirm(page);
  await notice(page, "没能存到这台手机上");
  assert.equal(await disk(page), null);
  assert.equal(await page.evaluate(() => localStorage.getItem("life-ledger-theme")), null, "settings only after the records");
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  await page.evaluate(() => sessionStorage.setItem("fail", "1"));
  await confirm(page);
  await notice(page, "没能存到这台手机上");
  assert.deepEqual([await disk(page), await photos(page)], [null, 2], "photos go in first");
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  await confirm(page);
  await appReady(page);
  assert.deepEqual(await counts(page), [3, 5, 2]);
}, { expectErrors: true }));

test("R3: killed before the record was written: welcome again, and the retry adds no photo twice", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  await page.evaluate(() => sessionStorage.setItem("kill", "1"));
  const reloaded = page.waitForEvent("load");
  await confirm(page);
  await reloaded;
  await welcome(page);
  assert.equal(await page.getByText("记录当下，理解过去").count(), 1);
  assert.deepEqual([await disk(page), await photos(page)], [null, 2]);
  await button(page, "继续").click();
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  await confirm(page);
  await appReady(page);
  assert.deepEqual(await counts(page), [3, 5, 2]);
}, { expectErrors: true }));

test("R3: killed while the settings were applied: an existing user with the records", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "dark.json", dark());
  await page.evaluate(() => sessionStorage.setItem("kill-preferences", "1"));
  const reloaded = page.waitForEvent("load");
  await confirm(page);
  await reloaded;
  await appReady(page);
  assert.equal(await page.locator("main.welcome").count(), 0);
  assert.equal((await record(page)).habits.length, 3);
}, { expectErrors: true }));

const habitIds = page => page.evaluate(() => window.LifeLedgerData.read().habits.map(habit => habit.id));

test("R3: old starter habits in a backup stay as they are, also after a restart", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  const backup = oldStarterBackup();
  await pick(page, backup.name, backup.buffer);
  await confirm(page);
  await appReady(page);
  await page.reload();
  await appReady(page);
  assert.deepEqual(await habitIds(page), OLD_IDS);
  assert.equal((await record(page)).meta.starterPackVersion, 2);
}));

// A clear that was cut off before its reload (the 2001002 release marks it "wipe"): it must be finished before the
// first record, not after it, where it would take the imported records and photos along.
test("R3: a cut-off clear is finished before the import, not after it", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  await confirm(page);
  await appReady(page);
  await page.reload();
  await appReady(page);
  assert.deepEqual(await counts(page), [3, 5, 2]);
  assert.notEqual(await page.evaluate(() => localStorage.getItem("life-ledger-local-edition")), "wipe");
}, { init: () => {
  if (sessionStorage.getItem("marked")) return;
  sessionStorage.setItem("marked", "1");
  localStorage.setItem("life-ledger-local-edition", "wipe");
} }));

// "Clear this device" in Settings reloads into the welcome screens with its mark still set: the clear has to end there.
// At a later start it would take the settings of the imported backup with it.
test("R3: a clear from Settings ends on the welcome screens, before the import", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "reminder.json", JSON.stringify({ ...JSON.parse(files["j2-three-habits.json"]), preferences: { version: 1, values: { reminder: { enabled: false, time: "07:30" } } } }));
  await confirm(page);
  await appReady(page);
  await page.reload();
  await appReady(page);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("life-ledger-reminder"))?.time), "07:30");
  assert.equal(await page.evaluate(() => window.LifeLedgerStateStore.getItem("life-ledger-clearing")), null);
}, { init: () => {
  if (sessionStorage.getItem("marked")) return;
  sessionStorage.setItem("marked", "1");
  localStorage.setItem("life-ledger-clearing", "1");
} }));

test("R3: starting empty after a failed import drops the photos that import wrote, and only those", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  await page.evaluate(() => sessionStorage.setItem("fail", "1"));
  await confirm(page);
  await notice(page, "没能存到这台手机上");
  assert.equal(await photos(page), 3);
  await button(page, "开始使用").click();
  await appReady(page);
  assert.equal(await photos(page), 1, "the photo from before stays");
}, { expectErrors: true, seed: () => new Promise((resolve, reject) => {
  const open = indexedDB.open("life-ledger-photos", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("photos", { keyPath: "id" }).createIndex("date", "date");
  open.onsuccess = () => {
    const tx = open.result.transaction("photos", "readwrite");
    tx.objectStore("photos").put({ id: "before", backupId: "before", date: "2026-01-01", bytes: new ArrayBuffer(4), type: "image/jpeg", width: 1, height: 1, createdAt: 1 });
    tx.oncomplete = () => { open.result.close(); resolve(); };
    tx.onerror = () => reject(tx.error);
  };
}) }));

test("R3: another backup after a failed import does not keep the first one's photos", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await pick(page, "full.llmedia", files["j12-full.llmedia"]);
  await page.evaluate(() => sessionStorage.setItem("fail", "1"));
  await confirm(page);
  await notice(page, "没能存到这台手机上");
  assert.equal(await photos(page), 2);
  await pick(page, "other.json", files["j2-three-habits.json"]);
  await confirm(page);
  await appReady(page);
  assert.equal(await photos(page), 0);
}, { expectErrors: true }));

test("spec 5: in the app without the file bridge, import says it is unavailable", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await button(page, "导入备份").click();
  await notice(page, "暂时无法导入");
  assert.equal(await disk(page), null);
}, { init: () => { window.__TAURI__ = { core: { invoke: async () => null } }; } }));

// The native file bridge handing out one file, so that the import runs the way it does in the app.
function fileBridge(base64) {
  const bytes = atob(base64);
  let at = 0;
  Object.assign(window.LifeLedgerAndroidBackup, {
    pickImport: async () => ({ uri: "file", displayName: "full.llmedia" }),
    documentLength: async () => ({ length: bytes.length }),
    openRead: async () => { at = 0; return { handle: 1 }; },
    readChunk: async (handle, max) => {
      if (at >= bytes.length) return { done: true };
      const part = bytes.slice(at, at += max);
      return { done: false, data: btoa(part) };
    },
    closeRead: async () => ({}),
  });
}
const inApp = () => ({ init: `(${nativeBridge})(); (${fileBridge})(${JSON.stringify(files["j12-full.llmedia"].toString("base64"))});` });

test("R3: while an import runs it says so, the buttons wait and system Back changes nothing", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await button(page, "导入备份").click();
  await page.getByRole("alertdialog").waitFor();
  // Holds the first photo write until released.
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer, held = new Promise(resolve => { window.release = resolve; });
    Blob.prototype.arrayBuffer = async function () { await held; return read.call(this); };
  });
  await confirm(page);
  await page.getByRole("status").filter({ hasText: "正在导入" }).waitFor();
  for (const name of ["开始使用", "导入备份", "返回"]) assert.equal(await button(page, name).isDisabled(), true, name);
  for (let press = 0; press < 3; press++) {
    await page.waitForFunction(() => window.backListeners() === 1);
    assert.equal(await page.evaluate(() => window.pressBack()), "handled");
    await page.waitForTimeout(500); // longer than the controller waits before it calls a layer stuck
    assert.equal(await page.getByRole("status").count(), 1);
    assert.equal(await button(page, "开始使用").count(), 1, "still screen 2");
  }
  await page.evaluate(() => window.release());
  await appReady(page);
  assert.deepEqual(await counts(page), [3, 5, 2]);
}, inApp));

test("R3: while the chosen file is read it says so, the buttons wait and system Back changes nothing", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  // Holds the first chunk until released.
  await page.evaluate(() => {
    const bridge = window.LifeLedgerAndroidBackup, read = bridge.readChunk, held = new Promise(resolve => { window.release = resolve; });
    bridge.readChunk = async (...args) => { await held; return read(...args); };
  });
  await button(page, "导入备份").click();
  await page.getByRole("status").filter({ hasText: "正在读取" }).waitFor();
  for (const name of ["开始使用", "导入备份", "返回"]) assert.equal(await button(page, name).isDisabled(), true, name);
  await page.waitForFunction(() => window.backListeners() === 1);
  assert.equal(await page.evaluate(() => window.pressBack()), "handled");
  await page.waitForTimeout(500);
  assert.equal(await button(page, "开始使用").count(), 1, "still screen 2");
  await page.evaluate(() => window.release());
  await page.getByRole("alertdialog").waitFor();
  assert.equal(await page.getByText("正在读取").count(), 0);
}, inApp));

test("spec 5: a full phone while the photos are written says so, not that the file is bad, and a retry works", { skip }, () => onFirstRun(async page => {
  await toScreen2(page);
  await button(page, "导入备份").click();
  await page.getByRole("alertdialog").waitFor();
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      if (this.transaction.db.name !== "life-ledger-photos") return add.apply(this, args);
      IDBObjectStore.prototype.add = add; // once
      Object.defineProperty(this.transaction, "error", { value: new DOMException("full", "QuotaExceededError") });
      this.transaction.abort();
      return undefined;
    };
  });
  await confirm(page);
  await notice(page, "请腾出一些空间后再试");
  assert.equal(await page.getByText("无法读取").count(), 0);
  assert.deepEqual([await disk(page), await photos(page)], [null, 0]);
  await button(page, "导入备份").click();
  await confirm(page);
  await appReady(page);
  assert.deepEqual(await counts(page), [3, 5, 2]);
}, () => ({ ...inApp(), expectErrors: true })));

test("R27: the schema is 5; a new user's first entry is exported and read back", { skip }, () => onFirstRun(async page => {
  assert.equal(BACKUP_SCHEMA_VERSION, 5);
  await welcome(page);
  await button(page, "跳过").click();
  await appReady(page);
  await page.locator(".ll-android-nav .kit-add").click();
  await page.locator(".ll-money-sheet").waitFor();
  await toMoney(page);
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.LifeLedgerData.read().ledger?.transactions.length === 1);
  const exported = await page.evaluate(() => JSON.stringify(window.LifeLedgerCore.backup.createBackup("all", { state: window.LifeLedgerData.read(), storage: localStorage, suffix: "" })));
  const read = importedPayload(JSON.parse(exported)).data;
  assert.deepEqual([JSON.parse(exported).schemaVersion, read.ledger.transactions.length, read.habits.length], [5, 1, 0]);
}));
