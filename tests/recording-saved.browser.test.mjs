// What is written on this device counts as saved; what was never saved by the user is not kept.
import assert from "node:assert/strict";
import { draft, failsFor, hosted, noteList, record, save, saved, toast } from "./helpers/voice-page.mjs";

const inCloud = async (page, cloud) => {
  for (let i = 0; i < 60 && !JSON.stringify(cloud.stored || "").includes("Spoken example"); i++) await page.waitForTimeout(250);
  return Object.values(cloud.stored?.logs || {}).map(log => log.note).filter(Boolean);
};
async function notUploaded(page, cloud) {
  await record(page);
  cloud.noUpload = true;
  await save(page);
  await saved(page);
  await toast(page, "Saved on this device, waiting to sync");
}

hosted("written but not uploaded: closed, and there once after a reload", async (page, cloud) => {
  await notUploaded(page, cloud);
  await page.reload();
  await page.waitForFunction(() => window.LifeLedgerData?.read());
  assert.deepEqual(await noteList(page), ["Spoken example"]);
  cloud.noUpload = false;
  await page.reload();
  assert.deepEqual(await inCloud(page, cloud), ["Spoken example"], "the sync after a restart takes it over");
});

hosted("written but not uploaded: the ordinary sync takes it up", async (page, cloud) => {
  await notUploaded(page, cloud);
  assert.doesNotMatch(JSON.stringify(cloud.stored || ""), /Spoken/);
  cloud.noUpload = false;
  assert.deepEqual(await inCloud(page, cloud), ["Spoken example"]);
});

hosted("after a failed write to disk the draft stays, and saving again adds it once", async page => {
  await record(page);
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    let fail = true;
    IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
      if (mode === "readwrite" && fail) { fail = false; throw new Error("disk full"); }
      return transaction.call(this, stores, mode, ...rest);
    };
  });
  await save(page);
  await failsFor(page, /This has not been added to your journal yet/);
  assert.equal(await draft(page).inputValue(), "Spoken example");
  assert.deepEqual(await noteList(page), ["Spoken example"], "it was the write to disk that failed");
  await save(page);
  await saved(page);
  await page.reload();
  await page.waitForFunction(() => window.LifeLedgerData?.read());
  assert.deepEqual(await noteList(page), ["Spoken example"]);
});
