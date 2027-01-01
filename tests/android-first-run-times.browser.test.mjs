// First start with a store whose save() also writes update times into the records: neither a backup nor an empty
// start counts as an edit made now.
import test from "node:test";
import assert from "node:assert/strict";
import { fixtures } from "../scripts/android-fixtures.mjs";
import { onFirstRun, skip, welcome, appReady, record } from "./helpers/first-run-page.mjs";

const button = (page, name) => page.getByRole("button", { name });

// save() puts `times` on records that changed since they were last saved or replaced; a backup brings its own.
async function withTimes(page) {
  await page.waitForFunction(() => window.LifeLedgerCore?.restore);
  await page.evaluate(() => {
    const core = window.LifeLedgerCore, { store, restore } = core;
    const content = state => JSON.stringify({ ...state, meta: undefined, times: undefined });
    let seen = content(store.getState());
    window.LifeLedgerCore = {
      ...core,
      store: {
        ...store,
        replaceState(next) { store.replaceState(next); seen = content(next); },
        save(options) {
          const state = store.getState();
          if (content(state) !== seen) state.times = { setBy: "save" };
          seen = content(state);
          return store.save(options);
        },
      },
      restore: {
        ...restore,
        restoredRecords(args) {
          const out = restore.restoredRecords(args);
          out.records.times = { setBy: "file" };
          return out;
        },
      },
    };
  });
}

test("the times a backup carries are unchanged after the first start", { skip }, () => onFirstRun(async page => {
  const files = await fixtures("2026-12-30");
  await welcome(page);
  await button(page, "继续").click();
  await withTimes(page);
  const chooser = page.waitForEvent("filechooser");
  await button(page, "导入备份").click();
  await (await chooser).setFiles({ name: "full.json", mimeType: "application/json", buffer: Buffer.from(files["j2-three-habits.json"]) });
  await page.getByRole("alertdialog").locator("[data-kit=ok]").click();
  await appReady(page);
  const stored = await record(page);
  assert.equal(stored.habits.length, 3);
  assert.deepEqual(stored.times, { setBy: "file" });
}));

test("starting with an empty app writes no times", { skip }, () => onFirstRun(async page => {
  await welcome(page);
  await button(page, "继续").click();
  await withTimes(page);
  await button(page, "开始使用").click();
  await appReady(page);
  const stored = await record(page);
  assert.deepEqual([stored.habits, stored.times], [[], undefined]);
}));
