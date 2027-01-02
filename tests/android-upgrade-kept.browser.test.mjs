// The 2001002 release marked "Clear this device" with "wipe" and never used the mark again: what the user added
// afterwards is still there when the new app starts with it (records, Journal photos, walls, insight and quote media).
import test from "node:test";
import assert from "node:assert/strict";
import { inPage, pageArgs, seedFor } from "../scripts/android-upgrade-check.mjs";
import { onFirstRun, skip, welcome, appReady, record } from "./helpers/first-run-page.mjs";

const marked = state => {
  const seed = seedFor(state, 1);
  return { ...seed, keys: { ...seed.keys, "life-ledger-local-edition": "wipe" } };
};
const media = async page => {
  const { stores } = await page.evaluate(inPage, pageArgs());
  for (const row of stores.photos) row.date = "";
  return stores;
};
// One item in each of the six stores.
const kept = async (page, when) => {
  const stores = await media(page);
  for (const [name, rows] of Object.entries(seedFor("cleared-media").stores)) assert.deepEqual(stores[name], rows, `${name} ${when}`);
};

test("a device marked \"wipe\" keeps its record and all media", { skip }, () => {
  const seed = marked("used");
  return onFirstRun(async page => {
    const check = async when => {
      await appReady(page);
      assert.equal(await page.locator("main.welcome").count(), 0);
      const stored = await record(page);
      assert.deepEqual([stored.habits.map(habit => habit.id), stored.logs["2026-01-02"]?.note], [["h-a"], "条目 1"], when);
      await kept(page, when);
    };
    await check("after the start");
    await page.reload();
    await check("after a restart");
  }, { seed: inPage, arg: pageArgs(seed) });
});

test("a device marked \"wipe\" with media and no record keeps the media, on the welcome screens and after starting", { skip }, () => {
  const seed = marked("cleared-media");
  return onFirstRun(async page => {
    await welcome(page);
    await page.getByRole("button", { name: "继续" }).waitFor();
    await kept(page, "on the welcome screens");
    await page.reload();
    await welcome(page);
    await kept(page, "after a restart");
    await page.getByRole("button", { name: "跳过" }).click();
    await appReady(page);
    await kept(page, "after starting");
    await page.reload();
    await appReady(page);
    await kept(page, "after another restart");
  }, { seed: inPage, arg: pageArgs(seed) });
});
