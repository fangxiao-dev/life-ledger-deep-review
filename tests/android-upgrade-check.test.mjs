// The comparisons of scripts/android-upgrade-check.mjs (the emulator steps are run by hand).
import test from "node:test";
import assert from "node:assert/strict";
import { SEED, KEPT_KEYS, PREF_KEYS, appStarted, oldAppStarted, compare, notSeeded, seedFor, STATES } from "../scripts/android-upgrade-check.mjs";

const snapshot = () => structuredClone({ ...SEED, welcome: false, started: true });

test("an unchanged snapshot has no difference and counts as seeded", () => {
  assert.deepEqual(compare(snapshot(), snapshot()), []);
  assert.deepEqual(notSeeded(SEED, snapshot()), []);
  assert.deepEqual(Object.keys(SEED.keys), [...KEPT_KEYS, ...PREF_KEYS]);
});

test("each kind of loss is reported", () => {
  for (const [name, change] of Object.entries({
    welcome: after => { after.welcome = true; },
    "did not finish starting": after => { delete after.started; },
    "record.focusSettings": after => { delete after.record.focusSettings.customTopics; },
    "record.habits": after => { after.record.habits = []; },
    "no record": after => { after.record = null; },
    "life-ledger-android-display-v1": after => { after.keys["life-ledger-android-display-v1"] = null; },
    "life-ledger-language": after => { after.keys["life-ledger-language"] = "en"; },
    "media differs": after => { after.stores.media[0].bytes[0] += 1; },
    "photos differs": after => { after.stores.photos = []; },
    "insights differs": after => { after.stores.insights = []; },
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

test("a blank page or one still loading has not started", () => {
  const page = ({ elements = [], readyState = "complete", widgets = true }) => {
    globalThis.document = { readyState, querySelector: selector => (elements.includes(selector) ? {} : null) };
    globalThis.window = widgets ? { LifeLedgerTodayWidgets: {} } : {};
    try { return appStarted(); } finally { delete globalThis.document; delete globalThis.window; }
  };
  assert.equal(page({ widgets: false }), false, "blank");
  assert.equal(page({ elements: [".ll-android-nav"], readyState: "loading" }), false, "scripts still loading");
  assert.equal(page({ elements: [".ll-android-nav"], widgets: false }), false, "no page scripts yet");
  assert.equal(page({ elements: [".ll-android-nav"] }), true);
  assert.equal(page({ elements: ["main.welcome"], readyState: "loading", widgets: false }), true);
});

test("an old build has started only with its own mark, not on a blank or loading page", () => {
  const page = ({ readyState = "complete", tab, ...globals }) => {
    globalThis.document = { readyState, querySelector: () => (tab === undefined ? null : { textContent: tab }) };
    globalThis.window = globals;
    try { return oldAppStarted(); } finally { delete globalThis.document; delete globalThis.window; }
  };
  const widgets = { LifeLedgerTodayWidgets: {} };
  assert.equal(page({}), false, "blank");
  assert.equal(page(widgets), false, "no mark of either build");
  assert.equal(page({ ...widgets, LifeLedgerUI: {} }), true, "6d2c061");
  assert.equal(page({ ...widgets, LifeLedgerUI: {}, readyState: "loading" }), false);
  assert.equal(page({ ...widgets, LifeLedgerAndroidCore: {}, tab: "" }), false, "1c4034e behind the launch quote");
  assert.equal(page({ ...widgets, tab: "今日" }), false, "1c4034e without its core");
  assert.equal(page({ ...widgets, LifeLedgerAndroidCore: {}, tab: "今日" }), true, "1c4034e");
});

test("a snapshot without a record proves nothing", () => {
  const empty = { ...snapshot(), record: null };
  assert.ok(compare(empty, structuredClone(empty)).includes("the snapshot has no record"));
});

test("each state writes what it says", () => {
  assert.deepEqual(STATES, ["used", "cleared-used", "cleared-media", "cleared-empty"]);
  for (const state of ["used", "cleared-used"]) assert.equal(seedFor(state, 7).record.meta.updatedAt, 7, state);
  const media = seedFor("cleared-media");
  assert.equal(media.record, null);
  assert.deepEqual(Object.entries(media.stores).map(([name, rows]) => [name, rows.length > 0]).filter(([, any]) => any).map(([name]) => name).sort(),
    ["insights", "media", "photos", "wall1", "wall2", "wall3"]);
  const blank = seedFor("cleared-empty");
  assert.equal(blank.record, null);
  assert.ok(Object.values(blank.stores).every(rows => rows.length === 0));
});

test("without a record the candidate must show the welcome screens and keep the media", () => {
  for (const state of ["cleared-media", "cleared-empty"]) {
    const before = { ...structuredClone(seedFor(state)), state, welcome: false };
    const after = () => ({ ...structuredClone(before), welcome: true, started: true });
    assert.deepEqual(compare(before, after()), [], state);
    assert.deepEqual(notSeeded(seedFor(state), before), [], state);
    assert.ok(compare(before, { ...after(), welcome: false }).includes("the welcome screen is not shown"), state);
    assert.ok(compare(before, { ...after(), record: snapshot().record }).includes("a record appeared"), state);
  }
  // The old build made a record of its own, and the candidate kept it: the state proves nothing.
  for (const state of ["cleared-media", "cleared-empty"]) {
    const before = { ...structuredClone(seedFor(state)), state, record: snapshot().record };
    assert.deepEqual(notSeeded(seedFor(state), before), ["a record that must not be there"], state);
    assert.deepEqual(compare(before, { ...structuredClone(before), welcome: false, started: true }),
      ["the old build has a record", "the welcome screen is not shown", "a record appeared"], state);
  }
  const before = { ...structuredClone(seedFor("cleared-media")), state: "cleared-media" };
  const lost = { ...structuredClone(before), welcome: true, started: true };
  lost.stores.wall3 = [];
  assert.deepEqual(compare(before, lost), ["wall3 differs"]);
});
