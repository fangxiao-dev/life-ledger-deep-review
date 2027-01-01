// "All history" with photos, in the running app with its real IndexedDB and private file system: everything restored
// from a bundle comes out again item by item, and an empty browser that takes that file exports the same. All records
// and media are fictional.
import assert from "node:assert/strict";
import { bundleFile, dayPhoto, hash, media, opened, uuid, wallItem } from "./helpers/media-bundle.mjs";
import { answerYes, exportAll, loaded, localEditions } from "./helpers/media-export.mjs";

const both = localEditions(5367);

const SAME = media("image/jpeg", 99); // the same bytes on two walls, under two ids
const ITEMS = [
  dayPhoto(1), dayPhoto(2, { date: "2026-08-13", contentType: "image/png", content: media("image/png", 2) }),
  wallItem(11, "wall", { content: SAME }),
  wallItem(12, "wall2", { content: SAME, x: 0, y: 100 }),
  wallItem(13, "wall3", { name: "clip.mp4", contentType: "video/mp4", content: media("video/mp4", 13, 200_000) }),
  { id: uuid(21), date: "__insight__", contentType: "image/png", content: media("image/png", 21) },
  { id: "img-1", backupId: "img-1", date: "__splash_image__", name: "Example scene.png", contentType: "image/png", createdAt: 7, content: media("image/png", 30) },
  { id: "aud-1", backupId: "aud-1", date: "__splash_audio__", name: "Example tune.mp3", contentType: "audio/mpeg", createdAt: 9, content: media("audio/mpeg", 31) },
];
// [date or mark, wall, id, name, type, time, x, y, hash], written out by hand from the items above.
const EXPECTED = [
  ["2026-08-12", null, "local-abc-1", null, "image/jpeg", 101, null, null, hash(media("image/jpeg", 1))],
  ["2026-08-13", null, "local-abc-2", null, "image/png", 102, null, null, hash(media("image/png", 2))],
  ["__wall__", "wall", uuid(11), "w11.jpg", "image/jpeg", 211, 10, 90, hash(SAME)],
  ["__wall__", "wall2", uuid(12), "w12.jpg", "image/jpeg", 212, 0, 100, hash(SAME)],
  ["__wall__", "wall3", uuid(13), "clip.mp4", "video/mp4", 213, 10, 90, hash(media("video/mp4", 13, 200_000))],
  ["__insight__", null, uuid(21), null, "image/png", 0, null, null, hash(media("image/png", 21))],
  ["__splash_image__", null, "img-1", "Example scene.png", "image/png", 7, null, null, hash(media("image/png", 30))],
  ["__splash_audio__", null, "aud-1", "Example tune.mp3", "audio/mpeg", 9, null, null, hash(media("audio/mpeg", 31))],
];
const listed = items => items.map(item => [item.date, item.wall ?? null, item.date.startsWith("_") ? item.id : item.backupId, item.name ?? null,
  item.contentType, item.createdAt, item.x ?? null, item.y ?? null, item.hash]);
const withoutTime = ({ exportedAt, data: { exportMeta: { exportedAt: _, ...exportMeta }, ...data }, ...backup }) => ({ ...backup, data: { ...data, exportMeta } });

async function restore(page, file) {
  await page.evaluate(() => LifeLedgerPage.openBackupDialog("import"));
  await page.locator("#importFile").setInputFiles(file);
  await page.locator("#restoreImport").waitFor({ state: "visible" });
  await Promise.all([page.waitForEvent("load"), page.locator("#restoreImport").click()]);
  await loaded(page);
  await answerYes(page);
}

both("everything comes out as it went in, and again from an empty browser", async open => {
  const first = await open();
  await restore(first, await bundleFile(ITEMS));
  await first.evaluate(id => LifeLedgerData.update(data => { data.insights = { weeks: { "2026-W33": { items: [{ id: "example", images: [{ id }] }] } }, marks: {}, deleted: {} }; }), uuid(21));
  // The dialog says beforehand what comes along.
  await first.evaluate(() => LifeLedgerPage.openBackupDialog("export"));
  await first.locator("#includePhotos").check();
  await first.locator("#exportLeftOut").getByText("To be included: day photos: 2 · photo wall items: 3 · insight pictures: 1 · quote pictures and music: 2").waitFor();
  const file = await exportAll(first);
  assert.match(file.name, /^life-ledger-complete-\d{4}-\d{2}-\d{2}\.llmedia$/);
  const one = await opened(file.buffer);
  assert.deepEqual(listed(one.items), EXPECTED);
  assert.equal(one.manifest.missing, undefined);
  assert.deepEqual(await first.evaluate(() => window.alerts), []);

  const second = await open();
  await restore(second, { name: file.name, mimeType: "application/octet-stream", buffer: file.buffer });
  const two = await opened((await exportAll(second)).buffer);
  assert.deepEqual(listed(two.items), EXPECTED);
  assert.deepEqual(withoutTime(two.manifest.backup), withoutTime(one.manifest.backup));
});
