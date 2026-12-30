// The comparison of scripts/android-upgrade-check.mjs (the emulator steps are run by hand).
import test from "node:test";
import assert from "node:assert/strict";
import { SEED, compare } from "../scripts/android-upgrade-check.mjs";

const snapshot = () => structuredClone({ ...SEED, welcome: false });

test("an unchanged snapshot has no difference", () => {
  assert.deepEqual(compare(snapshot(), snapshot()), []);
});

test("each kind of loss is reported", () => {
  for (const [name, change] of Object.entries({
    welcome: after => { after.welcome = true; },
    "record.focusSettings": after => { delete after.record.focusSettings.customTopics; },
    "record.habits": after => { after.record.habits = []; },
    "no record": after => { after.record = null; },
    "life-ledger-android-display-v1": after => { after.keys["life-ledger-android-display-v1"] = null; },
    "splash media": after => { after.media = []; },
  })) {
    const after = snapshot();
    change(after);
    assert.ok(compare(snapshot(), after).some(line => line.includes(name === "welcome" ? "welcome" : name)), name);
  }
});
