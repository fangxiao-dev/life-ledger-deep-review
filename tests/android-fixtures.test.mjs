// The walkthrough fixtures follow the device date and are read back by the app's own readers.
import test from "node:test";
import assert from "node:assert/strict";
import { days, fixtures } from "../scripts/android-fixtures.mjs";
import { importedPayload } from "../core/backup.js";

test("days cross month and year edges", () => {
  assert.deepEqual(days("2027-01-01"), { today: "2027-01-01", yesterday: "2026-12-31", lastMonth: "2026-12-15" });
  assert.deepEqual(days("2028-03-01"), { today: "2028-03-01", yesterday: "2028-02-29", lastMonth: "2028-02-15" });
  assert.throws(() => days("tomorrow"));
});

for (const today of ["2026-12-30", "2027-03-01"]) {
  test(`fixtures for ${today} read back with the expected counts and dates`, async () => {
    const day = days(today);
    const files = await fixtures(today);
    const read = text => importedPayload(JSON.parse(text)).data;

    const j2 = read(files["j2-three-habits.json"]);
    assert.equal(j2.habits.length, 3);
    assert.ok(j2.habits.every(habit => habit.versions[0].frequency === "daily"));
    assert.deepEqual(Object.keys(j2.logs).sort(), [day.lastMonth, day.yesterday], "today is left for the walkthrough");

    assert.equal(read(files["j9-one-entry.json"]).ledger.transactions.length, 1);

    const media = globalThis.LifeLedgerMediaBackup;
    const bundle = await media.parseBundle(new Blob([files["j12-full.llmedia"]]));
    const j12 = importedPayload(bundle.manifest.backup).data;
    assert.equal(j12.habits.length, 3);
    assert.deepEqual(j12.ledger.transactions.map(tx => tx.date), [day.today, day.today, day.yesterday, day.yesterday, day.lastMonth]);
    assert.deepEqual(bundle.entries.map(entry => entry.photo.date), [day.today, day.today]);

    await assert.rejects(media.parseBundle(new Blob([files["j12-truncated.llmedia"]])));
  });
}
