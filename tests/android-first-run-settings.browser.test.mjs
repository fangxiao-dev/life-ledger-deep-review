// S-first-run: the old Settings entries after a blank start (R3): restore, undo and clearing keep out starter habits.
import test from "node:test";
import assert from "node:assert/strict";
import { fixtures } from "../scripts/android-fixtures.mjs";
import { onFirstRun, skip, welcome, appReady, record } from "./helpers/first-run-page.mjs";
import { oldStarterBackup, OLD_IDS } from "./helpers/starter-backup.mjs";

const habits = async page => (await record(page)).habits.length;
const openSettings = page => page.locator("#settingsButton").click();
// Restoring and undoing load the page again.
async function reloading(page, button) {
  const loaded = page.waitForEvent("load");
  await page.locator(button).click();
  await loaded;
  await appReady(page);
}

test("R3: restore from Settings, undo it, then clear: no starter habits, back to the welcome screens", { skip }, () => onFirstRun(async page => {
  const one = JSON.parse((await fixtures("2026-12-30"))["j2-three-habits.json"]);
  one.data.habits = one.data.habits.slice(0, 1);
  await welcome(page);
  await page.getByRole("button", { name: "跳过" }).click();
  await appReady(page);

  await openSettings(page);
  await page.locator("#settingsBackup").click();
  await page.locator("#backupImportTab, [data-backup-tab=import]").first().click();
  await page.locator("#importFile").setInputFiles({ name: "one.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(one)) });
  await reloading(page, "#restoreImport");
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 1);
  await openSettings(page);
  await page.locator("#settingsBackup").click();
  await page.locator("#backupImportTab, [data-backup-tab=import]").first().click();
  await reloading(page, "#undoRestore");
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 0);
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  assert.equal(await habits(page), 0);

  await page.evaluate(() => localStorage.setItem("life-ledger-android-display-v1", '{"fontScale":"large"}'));
  await openSettings(page);
  await page.locator("#settingsClearLocal").click();
  await welcome(page);
  assert.equal(await page.evaluate(() => localStorage.getItem("life-ledger-android-display-v1")), '{"fontScale":"large"}');
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("life-ledger-android-draft-"))), []);
  assert.equal(await record(page), null);
}));

const storedIds = async page => (await record(page)).habits.map(habit => habit.id);
async function backupTab(page) {
  await openSettings(page);
  await page.locator("#settingsBackup").click();
  await page.locator("#backupImportTab, [data-backup-tab=import]").first().click();
}

test("R3: old starter habits restored from Settings, and brought back by undo, survive a restart as they are", { skip }, () => onFirstRun(async page => {
  const restart = async () => { await page.reload(); await appReady(page); };
  await welcome(page);
  await page.getByRole("button", { name: "跳过" }).click();
  await appReady(page);
  await backupTab(page);
  await page.locator("#importFile").setInputFiles(oldStarterBackup());
  await reloading(page, "#restoreImport");
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 4);
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await restart();
  assert.deepEqual(await storedIds(page), OLD_IDS);

  // Another restore on top (its safety copy holds the old habits), then undo: they come back through the undo path.
  const other = JSON.parse(oldStarterBackup().buffer);
  other.data.habits = other.data.habits.slice(3);
  await backupTab(page);
  await reloading(page, "#undoRestore");
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 0);
  await backupTab(page);
  await page.locator("#importFile").setInputFiles(oldStarterBackup());
  await reloading(page, "#restoreImport");
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 4);
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await restart();
  // The first undo is spent; a new restore of one habit, then undo, returns to the four.
  await page.evaluate(() => { window.LifeLedgerStateStore.removeItem("life-ledger-restore-safety-v1"); return window.LifeLedgerStateStore.flush(); });
  await backupTab(page);
  await page.locator("#importFile").setInputFiles({ name: "other.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(other)) });
  await reloading(page, "#restoreImport");
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 1);
  await backupTab(page);
  await reloading(page, "#undoRestore");
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 4);
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await restart();
  assert.deepEqual(await storedIds(page), OLD_IDS);
}));
