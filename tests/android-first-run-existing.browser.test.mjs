// S-first-run, R2: an existing user goes straight in with everything as it was; an unreadable store stops the app.
import test from "node:test";
import assert from "node:assert/strict";
import { toMoney } from "./helpers/android-page.mjs";
import { onFirstRun, skip, appReady, writes, disk, record } from "./helpers/first-run-page.mjs";

const BROKEN = { "the record does not parse": '{"habits":[{"id":"h-a"', "the record has no habits": '{"logs":{}}', "habits is not a list": '{"habits":{"a":1},"logs":{}}' };
for (const [name, raw] of Object.entries(BROKEN)) {
  test(`R2: ${name}: reload screen, no write, the string unchanged`, { skip }, () => onFirstRun(async page => {
    await page.getByRole("button", { name: "重新打开" }).waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => Boolean(window.LifeLedgerCore || window.LifeLedgerData)), false, "no further script runs");
    assert.equal(await disk(page), raw);
    // The one write is the storage's own move of the old localStorage copy, unchanged.
    assert.equal(await writes(page), "put;");
    await page.reload({ waitUntil: "commit" });
    await page.getByRole("button", { name: "重新打开" }).waitFor();
    assert.deepEqual([await writes(page), await disk(page)], ["put;", raw]);
  }, { record: raw }));
}

// Never migrated, records still in localStorage (the first upgrade from the 2001002 release): spec 2.2 says stop.
test("R2: the store does not open although localStorage holds records: reload, no write", { skip }, () => onFirstRun(async page => {
  await page.getByRole("button", { name: "重新打开" }).waitFor();
  assert.equal(await page.evaluate(() => Boolean(window.LifeLedgerData)), false);
  assert.equal(await writes(page), "");
  assert.equal(await page.evaluate(() => localStorage.getItem("life-ledger-v1")), '{"habits":[],"logs":{}}');
}, { expectErrors: true, record: '{"habits":[],"logs":{}}', init: () => { IDBFactory.prototype.open = () => { throw new Error("blocked"); }; } }));

for (const migrated of [false, true]) {
  test(`R2: the store does not open (${migrated ? "after" : "before"} the move to IndexedDB): reload, no write`, { skip }, () => onFirstRun(async page => {
    await page.getByRole("button", { name: "重新打开" }).waitFor();
    assert.equal(await page.locator("main.welcome:not(.welcome-reload)").count(), 0);
    assert.equal(await writes(page), "");
  }, { expectErrors: true, arg: migrated, init: marker => {
    if (marker) localStorage.setItem("life-ledger-store-v1", "1");
    IDBFactory.prototype.open = () => { throw new Error("blocked"); };
  } }));
}

// Everything spec 2.1 says is kept, as 1c4034e writes it.
const KEPT = {
  "life-ledger-android-splash-v1": '{"enabled":true,"theme":"mon"}',
  "life-ledger-android-today-cards-v1": '["habits","mood"]',
  "life-ledger-android-display-v1": '{"fontScale":"large","reducedMotion":true}',
  "life-ledger-android-last-backup": "1765100000000",
  "life-ledger-android-onboarded-v1": "1",
  "life-ledger-ledger-onboarding-dismissed": "1",
};
const OLD = JSON.stringify({
  habits: [{ id: "h-a", name: "习惯 A", icon: "target", color: "sage", active: true, versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", scheduleTime: "", periodTarget: null, countsTowardDaily: true, effectiveDate: "2026-01-01" }] }],
  logs: { "2026-01-02": { completed: ["h-a"], mood: "平静", moodReason: "", note: "条目 1" } },
  reviews: { "2026-01": "条目" }, dailyGoals: {}, weeklyGoals: {}, longTermGoals: [], weeklyOutputs: {}, weeklyReviews: {}, focusSessions: [],
  focusSettings: { preset: "classic", focusMinutes: 25, breakMinutes: 5, defaultTopic: "", sound: true, notify: true, wakeLock: true, customTopics: ["条目 1", "条目 2"] },
  meta: { updatedAt: 1765100000000, starterPackVersion: 2 },
});
// The splash media as public/android-face.js of 1c4034e stores it: keyPath "id", the file as bytes.
const seedMedia = async () => {
  const db = await new Promise(resolve => {
    const open = indexedDB.open("life-ledger-splash-media", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("media", { keyPath: "id" });
    open.onsuccess = () => resolve(open.result);
  });
  const tx = db.transaction("media", "readwrite");
  for (const [id, kind, contentType] of [["splash-img-1", "image", "image/jpeg"], ["splash-aud-1", "audio", "audio/mpeg"]]) {
    tx.objectStore("media").put({ id, kind, name: "条目", contentType, bytes: new Uint8Array([1, 2, 3, id.length]).buffer, width: 0, height: 0, createdAt: 1 });
  }
  await new Promise(resolve => { tx.oncomplete = resolve; });
  db.close();
};
const media = page => page.evaluate(() => new Promise(resolve => {
  const open = indexedDB.open("life-ledger-splash-media", 1);
  open.onsuccess = () => {
    const all = open.result.transaction("media").objectStore("media").getAll();
    all.onsuccess = () => { open.result.close(); resolve(all.result.map(row => ({ ...row, bytes: [...new Uint8Array(row.bytes)] }))); };
  };
}));

test("R2: an existing user keeps every kept key through the four tabs and one new entry", { skip }, () => onFirstRun(async page => {
  await appReady(page);
  assert.equal(await page.locator("main.welcome").count(), 0);
  const splash = await media(page);
  assert.deepEqual(splash.map(row => row.bytes), [[1, 2, 3, 12], [1, 2, 3, 12]]);
  for (const tab of [1, 2, 3, 0]) await page.locator(".ll-android-nav .kit-tab").nth(tab).click();
  await page.locator(".ll-android-nav .kit-add").click();
  await page.locator(".ll-money-sheet").waitFor();
  await toMoney(page);
  await page.keyboard.type("12");
  await page.locator("[data-money-save]").click(); // Enter is the tapped section tab's
  await page.waitForFunction(() => window.LifeLedgerData.read().ledger?.transactions.length === 1);
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  const before = JSON.parse(OLD), stored = await record(page);
  const { ledger, meta, ...rest } = stored;
  const { meta: oldMeta, ...old } = before;
  assert.deepEqual(rest, old);
  assert.equal(meta.starterPackVersion, oldMeta.starterPackVersion);
  assert.equal(ledger.transactions.length, 1);
  assert.deepEqual(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(KEPT)), KEPT);
  assert.deepEqual(await media(page), splash);
}, { record: OLD, arg: KEPT, seed: seedMedia, init: kept => {
  if (sessionStorage.getItem("kept")) return;
  sessionStorage.setItem("kept", "1");
  for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
} }));

// R23: the hidden sample route keeps working (release screenshots) and leaves the user's record key alone.
const OWN = '{"habits":[],"logs":{},"meta":{"starterPackVersion":2}}';
for (const [name, stored] of [["on fresh storage", undefined], ["beside the user's records", OWN]]) {
  test(`R23: the sample route ${name} shows the fictional records, no welcome screens, the main record unchanged`, { skip }, () => onFirstRun(async (page, { url }) => {
    await (stored ? appReady(page) : page.locator("main.welcome").waitFor());
    const before = await disk(page);
    assert.equal(before, stored ?? null);
    await page.goto(`${url}/?local-preview=demo-showcase-v1`);
    await appReady(page);
    await page.locator("#todayHabits .habit-card").first().waitFor();
    assert.deepEqual(await page.evaluate(() => {
      const data = window.LifeLedgerData.read();
      return [document.querySelectorAll("main.welcome").length, data.habits.length, data.meta.demo.active, data.ledger.transactions.length > 0];
    }), [0, 8, true, true]);
    await page.evaluate(() => window.LifeLedgerStateStore.flush());
    assert.equal(await disk(page), before);
  }, { record: stored }));
}
