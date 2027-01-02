// S-first-run. R29: the commit entry waits for the disk and takes back only its own change. The queue and the other
// failure cases are in android-first-run-queue.browser.test.mjs (file time limit).
import test from "node:test";
import assert from "node:assert/strict";
import { onApp, skip } from "./helpers/submit-page.mjs";

const CHANGES = {
  add: ["a", "b", "c", "d"],
  delete: ["a", "c"],
  reorder: ["c", "a", "b"],
};
const APPLY = `({
  add: data => { data.habits.push(window.habit("d")); },
  delete: data => { data.habits.splice(1, 1); },
  reorder: data => { data.habits.unshift(data.habits.pop()); },
})`;

for (const [name, expected] of Object.entries(CHANGES)) {
  test(`R29 ${name}: resolves only once the disk has it; a failed write is taken back`, { skip }, () => onApp(async (page, reload) => {
    const failed = await page.evaluate(async ([apply, name]) => {
      const change = eval(apply)[name];
      const before = window.unstamped(structuredClone(window.records()));
      let repaints = 0;
      window.LifeLedgerData.subscribe(() => repaints++);
      window.__fail = 1;
      const result = await window.Commit.submit(name, change);
      // flush() retries whatever is still queued: it must be the reverted copy, not the failed one.
      await window.LifeLedgerStateStore.flush();
      return { ok: result.ok, error: Boolean(result.error), repaints, before, memory: window.unstamped(window.records()), disk: window.unstamped(await window.disk()) };
    }, [APPLY, name]);
    assert.deepEqual([failed.ok, failed.error], [false, true]);
    assert.deepEqual(failed.memory, failed.before);
    assert.deepEqual(failed.disk, failed.before, "the reverted copy replaced the queued one");
    assert.equal(failed.repaints, 2, "views repaint for the change and again for taking it back");

    // A later ordinary save and a reload bring nothing back.
    await page.evaluate(async () => {
      window.LifeLedgerData.update(data => { data.reviews["2026-01"] = "条目 1"; });
      await window.LifeLedgerStateStore.flush();
    });
    await reload();
    assert.deepEqual(await page.evaluate(() => window.ids(window.records().habits)), ["a", "b", "c"]);

    const saved = await page.evaluate(async ([apply, name]) => {
      const result = await window.Commit.submit(name, eval(apply)[name]);
      return { result, disk: window.ids((await window.disk()).habits) };
    }, [APPLY, name]);
    assert.deepEqual(saved, { result: { ok: true }, disk: expected });
  }));
}
