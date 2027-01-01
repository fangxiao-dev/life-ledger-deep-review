// Restoring photo walls in the synced edition, against the local stand-in for the cloud: another browser sees them, and
// a device's photos that never reached the cloud come along. Everything is fictional.
import assert from "node:assert/strict";
import { bundleFile, dayPhoto, hash, media, uuid, wallItem } from "./helpers/media-bundle.mjs";
import { fakeCloud, inCloud, restore, serverHash, setRecords } from "./helpers/media-cloud.mjs";

const { cloudTest, start } = fakeCloud(5364);
const shown = (page, wall, name) => page.evaluate(wall => LifeLedgerTodayCards.show(wall), wall)
  .then(() => page.locator(`#todayView > [data-card="${wall}"] img[alt="${name}"]`).waitFor({ state: "attached" }));

cloudTest("a second, fresh browser sees the restored walls", async () => {
  const first = await start();
  await setRecords(first, { wallMedia: {} });
  const items = [wallItem(11), wallItem(12, "wall2"), dayPhoto(1)];
  await restore(first, await bundleFile(items));
  const walls = { wall: [uuid(11)], wall2: [uuid(12)] };
  assert.deepEqual((await inCloud(first)).walls, walls);
  assert.deepEqual(await first.evaluate(() => window.alerts), []);

  const second = await start();
  assert.deepEqual((await inCloud(second)).walls, walls);
  for (const n of [11, 12]) assert.equal(await serverHash(second, uuid(n)), hash(media("image/jpeg", n)));
  assert.deepEqual(await second.evaluate(() => fetch("/api/photos?from=2026-08-01&to=2026-08-31").then(r => r.json()).then(data => data.photos.map(photo => photo.backupId))), ["local-abc-1"]);
  await shown(second, "wall", "w11.jpg");
  await first.context().close();
  await second.context().close();
});

cloudTest("photos on the device's wall before its first list stay visible after a restore", async () => {
  const page = await start();
  await page.evaluate(([id, bytes]) => new Promise((resolve, reject) => {
    const request = indexedDB.open("life-ledger-wall-3", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("photos", { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction("photos", "readwrite");
      tx.objectStore("photos").put({ id, name: "mine.jpg", type: "image/jpeg", blob: new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), created: 1, x: 50, y: 50 });
      tx.oncomplete = () => { request.result.close(); resolve(); };
    };
  }), [uuid(31), [...media("image/jpeg", 31)]]);
  await restore(page, await bundleFile([wallItem(32, "wall3")]));
  assert.deepEqual((await inCloud(page)).walls.wall3, [uuid(31), uuid(32)]);
  assert.equal(await serverHash(page, uuid(31)), hash(media("image/jpeg", 31)));
  await shown(page, "wall3", "mine.jpg");
  await page.context().close();
});
