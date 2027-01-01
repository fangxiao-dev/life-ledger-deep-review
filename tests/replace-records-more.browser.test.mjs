// More of what holds for every replacement of the records: photos in the file, the user's own photos, and clearing.
// Undo and refused files are in replace-records-undo. Everything is fictional.
import assert from "node:assert/strict";
import { FILE, WRITE, base, both, noteOn, open, putPhoto, read, reload, replaces, update } from "./helpers/sample-page.mjs";
import { clearDevice } from "./helpers/sample-ends.mjs";

const LOCAL = `${base}?mode=local`;
// A media backup of one month with one photo, made by the app's own code.
const mediaFile = page => page.evaluate(async file => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  canvas.getContext("2d").fillRect(0, 0, 8, 8);
  const blob = await new Promise(done => canvas.toBlob(done, "image/jpeg"));
  const bundle = await LifeLedgerMediaBackup.createBundle(file, [{ id: "example", date: "2020-02-02", type: "image/jpeg", size: blob.size, width: 8, height: 8, created: 1, url: URL.createObjectURL(blob) }]);
  return [...new Uint8Array(await bundle.arrayBuffer())];
}, FILE);
const photoDays = (page, name) => page.evaluate(name => new Promise(done => {
  const request = indexedDB.open(name);
  request.onsuccess = () => { const db = request.result; db.transaction("photos").objectStore("photos").getAll().onsuccess = event => { db.close(); done(event.target.result.map(photo => photo.date)); }; };
}), name);

both("a month with photos over an unchanged sample: the sample gives way, the photos of the file are not taken for the user's", async page => {
  const buffer = Buffer.from(await mediaFile(page));
  await page.evaluate(() => { window.appConfirm = async () => true; LifeLedgerPage.openBackupDialog("import"); });
  await page.locator("#importFile").setInputFiles({ name: "backup.llmedia", mimeType: "application/octet-stream", buffer });
  await replaces(page, () => page.locator("#restoreImport").click());
  assert.deepEqual([await read(page), await noteOn(page, "2020-02-02")], [{ active: false, logs: 1, mine: undefined }, "From the backup"]);
  assert.deepEqual(await photoDays(page, "life-ledger-photos-preview-demo-showcase-v1"), ["2020-02-02"]);
});

// A month file with a photo over the unchanged sample, chosen the way a user does it.
const choose = async (page, buffer) => {
  await page.evaluate(() => { window.appConfirm = async () => true; document.querySelector("#settingsButton").click(); });
  await page.locator("#settingsBackup").click();
  await page.locator("#backupImportTab").click();
  await page.locator("#importFile").setInputFiles({ name: "backup.llmedia", mimeType: "application/octet-stream", buffer });
  await page.locator("#restoreImport").waitFor();
};
// The first try writes the photo and then fails to write the records; the message is read and dismissed.
const failFirstTry = async (page, buffer) => {
  await choose(page, buffer);
  await page.evaluate(() => {
    window.appAlert = async text => { window.said = text; };
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.transaction.db.name !== "life-ledger-store") return put.apply(this, args);
      IDBObjectStore.prototype.put = put;
      this.transaction.abort();
    };
    document.querySelector("#restoreImport").click();
  });
  await page.waitForFunction(() => window.said && !document.body.inert);
  assert.match(await page.evaluate(() => window.said), /Your records are unchanged[\s\S]*Pictures already stored stay/);
  assert.deepEqual(await photoDays(page, "life-ledger-photos-preview-demo-showcase-v1"), ["2020-02-02"]);
};

both("a photo restore tried again over the unchanged sample: the sample still gives way", async page => {
  const buffer = Buffer.from(await mediaFile(page));
  await failFirstTry(page, buffer);
  await choose(page, buffer);
  await replaces(page, () => page.locator("#restoreImport").click());
  assert.deepEqual([await read(page), await noteOn(page, "2020-02-02")], [{ active: false, logs: 1, mine: undefined }, "From the backup"]);
  assert.deepEqual(await photoDays(page, "life-ledger-photos-preview-demo-showcase-v1"), ["2020-02-02"]);
});

both("an entry written into the sample between two tries keeps the sample, and the file is merged in", async page => {
  const buffer = Buffer.from(await mediaFile(page));
  await failFirstTry(page, buffer);
  await update(page, WRITE);
  await choose(page, buffer);
  await replaces(page, () => page.locator("#restoreImport").click());
  const { active, mine } = await read(page);
  assert.deepEqual([active, mine, await noteOn(page, "2020-02-02")], [true, "My own example", "From the backup"]);
  assert.deepEqual(await photoDays(page, "life-ledger-photos-preview-demo-showcase-v1"), ["2020-02-02"]);
});

both("Clear this device keeps day photos", async page => {
  await open(page, LOCAL);
  await update(page, WRITE);
  await putPhoto(page, "life-ledger-photos");
  await clearDevice(page);
  assert.deepEqual([(await read(page)).logs, await photoDays(page, "life-ledger-photos")], [0, ["2020-01-01"]]);
});

both("records that another window saved first: clearing is refused and says so, instead of leaving them", async page => {
  await open(page, LOCAL);
  await clearDevice(page);
  await page.evaluate(() => new Promise(done => { // another window, straight into the store
    const request = indexedDB.open("life-ledger-store");
    request.onsuccess = () => { const tx = request.result.transaction("kv", "readwrite"); tx.objectStore("kv").put("{}", "life-ledger-sync-base-v1"); tx.oncomplete = () => { request.result.close(); done(); }; };
  }));
  const said = await page.evaluate(() => new Promise(done => {
    window.appConfirm = async () => true;
    window.appAlert = async text => done(text);
    document.querySelector("#settingsClearLocal").click();
  }));
  assert.match(said, /changed in another window.*Reload the page/);
  await reload(page);
  await clearDevice(page);
  assert.deepEqual(await page.evaluate(() => LifeLedgerStateStore.keys()), []);
});
