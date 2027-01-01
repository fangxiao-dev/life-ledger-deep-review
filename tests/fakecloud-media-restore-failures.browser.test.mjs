// A media restore in the synced edition that does not go through: a lost connection, and a file the server already has
// with other bytes. Against the local stand-in for the cloud. Everything is fictional.
import assert from "node:assert/strict";
import { bundleFile, hash, media, uuid, wallItem } from "./helpers/media-bundle.mjs";
import { fakeCloud, inCloud, pick, restore, serverHash, setRecords, synced } from "./helpers/media-cloud.mjs";

const { cloudTest, start } = fakeCloud(5365);

cloudTest("a connection cut during the upload leaves records and list as they were, and a second try completes", async () => {
  const page = await start();
  await setRecords(page, { logs: { "2020-01-01": { completed: [], note: "one" } }, wallMedia: { wall: [] } });
  let uploads = 0;
  await page.route("**/api/wall/**", route => (route.request().method() === "PUT" && ++uploads === 2 ? route.abort("connectionfailed") : route.continue()));
  const file = await bundleFile([wallItem(41), wallItem(42)]);
  await pick(page, file);
  await page.locator("#restoreImport").click();
  await page.waitForFunction(() => window.alerts.length === 1);
  assert.match(await page.evaluate(() => window.alerts[0]), /no connection[\s\S]*unchanged[\s\S]*already stored stay/);
  await synced(page);
  const before = { notes: ["one"], walls: { wall: [] } };
  assert.deepEqual(await inCloud(page), before);
  assert.deepEqual(await page.evaluate(() => [LifeLedgerData.read().logs["2020-01-01"].note, LifeLedgerData.read().wallMedia]), ["one", { wall: [] }]);
  await page.unroute("**/api/wall/**");
  await restore(page, file);
  assert.deepEqual(await inCloud(page), { notes: ["restored"], walls: { wall: [uuid(41), uuid(42)] } });
  for (const n of [41, 42]) assert.equal(await serverHash(page, uuid(n)), hash(media("image/jpeg", n)));
  await page.context().close();
});

cloudTest("a file the server has under the same id with other bytes stays, and the item is not listed", async () => {
  const page = await start();
  await setRecords(page, { wallMedia: { wall: [] } });
  await page.evaluate(([id, bytes]) => fetch(`/api/wall/${id}`, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: new Uint8Array(bytes) }), [uuid(51), [...media("image/jpeg", 1)]]);
  await restore(page, await bundleFile([wallItem(51), wallItem(52)]));
  assert.deepEqual((await inCloud(page)).walls, { wall: [uuid(52)] });
  assert.equal(await serverHash(page, uuid(51)), hash(media("image/jpeg", 1)));
  await page.waitForFunction(() => window.alerts.length === 1);
  assert.match(await page.evaluate(() => window.alerts[0]), /1 item\(s\) were not restored: a different file/);
  await page.context().close();
});
