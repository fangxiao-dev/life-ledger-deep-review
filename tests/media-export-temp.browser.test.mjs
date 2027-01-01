// The temporary file of an export in a real private file system: gone after a cancel, a failed write and a restart, and
// two windows do not take each other's. Everything is fictional.
import assert from "node:assert/strict";
import { media, opened, uuid } from "./helpers/media-bundle.mjs";
import { answerYes, exportAll, loaded, localEditions, startExport, temporary } from "./helpers/media-export.mjs";

const both = localEditions(5368);
const until = async check => { for (let i = 0; i < 100 && !await check(); i++) await new Promise(done => setTimeout(done, 100)); assert.ok(await check()); };

// One day photo, stored the way the app stores it.
const addPhoto = page => page.evaluate(bytes => new Promise((resolve, reject) => {
  const request = indexedDB.open("life-ledger-photos", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("photos", { keyPath: "id" }).createIndex("date", "date");
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const tx = request.result.transaction("photos", "readwrite");
    tx.objectStore("photos").put({ id: "local-1", backupId: "local-abc-1", date: "2026-08-12", bytes: new Uint8Array(bytes).buffer, type: "image/jpeg", width: 8, height: 6, createdAt: 101 });
    tx.oncomplete = () => { request.result.close(); resolve(); };
  };
}), [...media("image/jpeg", 1)]);

both("a cancel leaves no file, also with the question open", async open => {
  const page = await open();
  await addPhoto(page);
  // A screenshot nobody stored: the export asks about it after the temporary file is written.
  await page.evaluate(id => {
    LifeLedgerData.update(data => { data.insights = { weeks: { "2026-W33": { items: [{ id: "example", images: [{ id }] }] } }, marks: {}, deleted: {} }; });
    window.asked = [];
    window.appConfirm = question => { window.asked.push(question); return new Promise(() => {}); };
  }, uuid(99));
  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  await startExport(page);
  await page.waitForFunction(() => window.asked.length === 1);
  assert.equal((await temporary(page)).length, 1);
  assert.equal(await page.locator("#exportCancel").textContent(), "Cancel export");
  await page.locator("#exportCancel").click();
  await until(async () => !(await temporary(page)).length);
  await page.locator("#exportConfirm:not([disabled])").waitFor();
  await startExport(page);
  await page.waitForFunction(() => window.asked.length === 2);
  await page.keyboard.press("Escape");
  await until(async () => !(await temporary(page)).length);
  assert.deepEqual([downloads, await page.evaluate(() => window.alerts)], [0, []]);
});

both("a failed write leaves no file", async open => {
  const page = await open();
  await addPhoto(page);
  await page.evaluate(() => { FileSystemWritableFileStream.prototype.write = () => Promise.reject(new DOMException("broken", "InvalidStateError")); });
  await startExport(page);
  await page.waitForFunction(() => window.alerts.length === 1);
  assert.match(await page.evaluate(() => window.alerts[0]), /did not finish/);
  assert.deepEqual(await temporary(page), []);
});

both("the file is there while the download may read it, and gone after a restart", async open => {
  const page = await open();
  await addPhoto(page);
  assert.equal((await opened((await exportAll(page)).buffer)).items.length, 1);
  assert.equal((await temporary(page)).length, 1);
  await page.reload();
  await loaded(page);
  await until(async () => !(await temporary(page)).length);
});

both("a second window keeps its own file and leaves the first one's", async open => {
  const first = await open();
  await addPhoto(first);
  await exportAll(first);
  const [mine] = await temporary(first);
  const second = await open(first.context());
  await exportAll(second);
  const two = await temporary(second);
  assert.equal(two.length, 2);
  assert.ok(two.includes(mine), "neither its start nor its export took it");
  await first.close();
  await answerYes(second);
  await exportAll(second);
  const left = await temporary(second);
  assert.equal(left.length, 2, "the closed window's file is gone; this one's earlier one may still be read");
  assert.ok(!left.includes(mine));
});
