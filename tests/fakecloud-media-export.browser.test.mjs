// "All history" with photos in the synced edition, against the local stand-in for the cloud: every file downloaded, a
// 404 counted as missing, and a cut connection making no file. Everything is fictional.
import assert from "node:assert/strict";
import { bundleFile, dayPhoto, hash, media, opened, uuid, wallItem } from "./helpers/media-bundle.mjs";
import { fakeCloud, restore, setRecords } from "./helpers/media-cloud.mjs";
import { exportAll, startExport, temporary } from "./helpers/media-export.mjs";

const { cloudTest, start } = fakeCloud(5369);
const ITEMS = [
  dayPhoto(1), wallItem(11), wallItem(12, "wall2", { x: 0, y: 100 }),
  { id: uuid(21), date: "__insight__", contentType: "image/png", content: media("image/png", 21) },
  { id: "img-1", backupId: "img-1", date: "__splash_image__", name: "Example scene.png", contentType: "image/png", createdAt: 7, content: media("image/png", 30) },
];
// [date or mark, wall, id, type, x, y, hash], written out by hand. The server sets the time of a day photo.
const EXPECTED = [
  ["2026-08-12", null, "local-abc-1", "image/jpeg", null, null, hash(media("image/jpeg", 1))],
  ["__wall__", "wall", uuid(11), "image/jpeg", 10, 90, hash(media("image/jpeg", 11))],
  ["__wall__", "wall2", uuid(12), "image/jpeg", 0, 100, hash(media("image/jpeg", 12))],
  ["__insight__", null, uuid(21), "image/png", null, null, hash(media("image/png", 21))],
  ["__splash_image__", null, "img-1", "image/png", null, null, hash(media("image/png", 30))],
];
const listed = items => items.map(item => [item.date, item.wall ?? null, item.date.startsWith("_") ? item.id : item.backupId, item.contentType, item.x ?? null, item.y ?? null, item.hash]);

async function filled() {
  const page = await start();
  await setRecords(page, { wallMedia: {} });
  await restore(page, await bundleFile(ITEMS));
  await setRecords(page, { insights: { weeks: { "2026-W33": { items: [{ id: "example", images: [{ id: uuid(21) }] }] } }, marks: {}, deleted: {} } });
  await page.evaluate(() => { window.alerts = []; });
  return page;
}

cloudTest("everything is downloaded into one file", async () => {
  const page = await filled();
  const { manifest, items } = await opened((await exportAll(page)).buffer);
  assert.deepEqual(listed(items), EXPECTED);
  assert.equal(manifest.missing, undefined);
  await page.context().close();
});

cloudTest("a 404 is counted as missing; a cut connection makes no file", async () => {
  const page = await filled();
  await page.route(`**/api/wall/${uuid(11)}`, route => route.fulfill({ status: 404, contentType: "application/json", body: '{"code":"WALL_NOT_FOUND"}' }));
  const { manifest, items } = await opened((await exportAll(page)).buffer);
  assert.deepEqual([manifest.missing, items.length], [{ wall: 1 }, 4]);
  await page.unroute(`**/api/wall/${uuid(11)}`);
  await page.route(`**/api/wall/${uuid(12)}`, route => route.abort("connectionfailed"));
  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  await page.evaluate(() => { window.alerts = []; });
  // The first, successful export's file stays while its download may read it; the failed one leaves none.
  const kept = await temporary(page);
  assert.equal(kept.length, 1);
  await startExport(page);
  await page.waitForFunction(() => window.alerts.length === 1);
  assert.match(await page.evaluate(() => window.alerts[0]), /no connection/);
  assert.deepEqual([downloads, await temporary(page)], [0, kept]);
  await page.context().close();
});
