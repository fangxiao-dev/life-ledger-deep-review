// S-first-run: "Import backup" on the second welcome screen (R3, R27, J12).
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { fixtures } from "../scripts/android-fixtures.mjs";
import { createBackup, importedPayload } from "../core/backup.js";
import { BACKUP_SCHEMA_VERSION } from "../core/config.js";
import { onFirstRun, skip, welcome, appReady, disk, record } from "./helpers/first-run-page.mjs";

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

test("R27: the schema stays 4; a new user's first entry is exported and read back", { skip }, () => onFirstRun(async page => {
  assert.equal(BACKUP_SCHEMA_VERSION, 4);
  await welcome(page);
  await button(page, "跳过").click();
  await appReady(page);
  await page.locator(".ll-android-nav .kit-add").click();
  await page.locator(".money-sheet input[name=amount]").fill("12");
  await page.locator(".money-sheet input[name=amount]").press("Enter");
  await page.waitForFunction(() => window.LifeLedgerData.read().ledger?.transactions.length === 1);
  const exported = await page.evaluate(() => JSON.stringify(window.LifeLedgerCore.backup.createBackup("all", { state: window.LifeLedgerData.read(), storage: localStorage, suffix: "" })));
  const read = importedPayload(JSON.parse(exported)).data;
  assert.deepEqual([JSON.parse(exported).schemaVersion, read.ledger.transactions.length, read.habits.length], [4, 1, 0]);
}));
