// S-first-run: the old Settings entries after a blank start (R3): restore, undo and clearing keep out starter habits.
import test from "node:test";
import assert from "node:assert/strict";
import { fixtures } from "../scripts/android-fixtures.mjs";
import { onFirstRun, skip, welcome, appReady, record } from "./helpers/first-run-page.mjs";

const habits = async page => (await record(page)).habits.length;
const openSettings = page => page.locator("#settingsButton").click();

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
  await page.locator("#restoreImport").click();
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 1);
  await openSettings(page);
  await page.locator("#settingsBackup").click();
  await page.locator("#backupImportTab, [data-backup-tab=import]").first().click();
  await page.locator("#undoRestore").click();
  await page.waitForFunction(() => window.LifeLedgerData.read().habits.length === 0);
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  assert.equal(await habits(page), 0);
  await page.locator("#exportCancel").click();

  await page.evaluate(() => localStorage.setItem("life-ledger-android-display-v1", '{"fontScale":"large"}'));
  await openSettings(page);
  await page.locator("#settingsClearLocal").click();
  await welcome(page);
  assert.equal(await page.evaluate(() => localStorage.getItem("life-ledger-android-display-v1")), '{"fontScale":"large"}');
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("life-ledger-android-draft-"))), []);
  assert.equal(await record(page), null);
}));
