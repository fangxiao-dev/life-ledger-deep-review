// The comparisons of scripts/android-upgrade-check.mjs (the emulator steps are run by hand).
import test from "node:test";
import assert from "node:assert/strict";
import { SEED, KEPT_KEYS, PREF_KEYS, compare, notSeeded } from "../scripts/android-upgrade-check.mjs";

const snapshot = () => structuredClone({ ...SEED, welcome: false });

test("an unchanged snapshot has no difference and counts as seeded", () => {
  assert.deepEqual(compare(snapshot(), snapshot()), []);
  assert.deepEqual(notSeeded(SEED, snapshot()), []);
  assert.deepEqual(Object.keys(SEED.keys), [...KEPT_KEYS, ...PREF_KEYS]);
});

test("each kind of loss is reported", () => {
  for (const [name, change] of Object.entries({
    welcome: after => { after.welcome = true; },
    "record.focusSettings": after => { delete after.record.focusSettings.customTopics; },
    "record.habits": after => { after.record.habits = []; },
    "no record": after => { after.record = null; },
    "life-ledger-android-display-v1": after => { after.keys["life-ledger-android-display-v1"] = null; },
    "life-ledger-language": after => { after.keys["life-ledger-language"] = "en"; },
    "media differs": after => { after.stores.media[0].bytes[0] += 1; },
    "photos differs": after => { after.stores.photos = []; },
    "wall2 differs": after => { after.stores.wall2[0].blob.pop(); },
  })) {
    const after = snapshot();
    change(after);
    assert.ok(compare(snapshot(), after).some(line => line.includes(name)), name);
  }
});

test("a seed the old build did not take is refused", () => {
  const taken = snapshot();
  taken.record.habits = [{ id: "exercise" }];
  delete taken.record.focusSettings.customTopics;
  taken.keys["life-ledger-theme"] = null;
  taken.stores.media = [];
  assert.deepEqual(notSeeded(SEED, taken), ["habits", "customTopics", "life-ledger-theme", "media"]);
});
