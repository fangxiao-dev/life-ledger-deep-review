// Upgrade check for the Android package (spec 2.1): records of an old build must read back unchanged in a candidate.
// Both builds use the test application id and the same signing key, and must be debuggable (WebView devtools).
//   1. adb install <old.apk>                                    (1c4034e or 6d2c061, built by hand)
//   2. node scripts/android-upgrade-check.mjs seed <snap.json> [state]
//      writes made-up data into it, lets the old app save and restart, and reads it back. States (a fresh install each):
//        used            records, settings and media (default)
//        cleared-used    "clear local data" of 1c4034e first, then used again
//        cleared-media   cleared, then photos only: Journal photo, three walls, insight image, quote media
//        cleared-empty   cleared, nothing added
//      The last two have no main record: the candidate must show the welcome screens and keep the media (or stay empty).
//   3. node scripts/android-upgrade-check.mjs check <snap.json> <candidate.apk>
//                                                               installs over it (data kept), reads again, compares
// ANDROID_SERIAL picks a device, ADB the adb program, ANDROID_PKG the application id.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const PKG = process.env.ANDROID_PKG || "app.zubinli.lifeledger.androidtest";
const RECORD_KEY = "life-ledger-v1";
// Spec 2.1, the rows marked as kept. The first-run and ledger-hint markers are not read by the new app.
export const KEPT_KEYS = ["life-ledger-android-splash-v1", "life-ledger-android-today-cards-v1", "life-ledger-android-display-v1", "life-ledger-android-last-backup"];
// Choices the user made that an upgrade must not lose either.
export const PREF_KEYS = ["life-ledger-language", "life-ledger-language-preference-set", "life-ledger-theme", "life-ledger-font",
  "life-ledger-reminder", "life-ledger-device-profile", "life-ledger-weather-city"];
// The IndexedDB stores, as 1c4034e creates them: name, object store, index.
const STORES = {
  media: ["life-ledger-splash-media", "media"], // public/android-face.js
  photos: ["life-ledger-photos", "photos", "date"], // public/photo-memories.js
  insights: ["life-ledger-insights", "images"], // ui/insight-media.js
  wall1: ["life-ledger-wall", "photos"], wall2: ["life-ledger-wall-2", "photos"], wall3: ["life-ledger-wall-3", "photos"], // public/today-widgets.js
};

const habit = { id: "h-a", name: "习惯 A", icon: "target", color: "sage", active: true,
  versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", scheduleTime: "", periodTarget: null, countsTowardDaily: true, effectiveDate: "2026-01-01" }] };
const media = (id, kind, contentType, bytes) => ({ id, kind, name: "条目", contentType, bytes, width: 0, height: 0, createdAt: 1 });
const picture = id => ({ id, name: "条目", type: "image/jpeg", blob: [255, 216, 7, 255, 217], created: 1, x: 50, y: 50 });
// `bytes` and `blob` are lists of numbers here; the page turns them into an ArrayBuffer and a Blob, and back.
export const SEED = {
  record: {
    habits: [habit], logs: { "2026-01-02": { completed: ["h-a"], mood: "平静", moodReason: "", note: "条目 1" } },
    focusSettings: { preset: "classic", focusMinutes: 25, breakMinutes: 5, defaultTopic: "", sound: true, notify: true, wakeLock: true, customTopics: ["条目 1", "条目 2"] },
    meta: { updatedAt: 0, starterPackVersion: 2 },
  },
  keys: {
    "life-ledger-android-splash-v1": '{"frequency":"off","lastShownDate":"","musicEnabled":false,"activeImageId":"splash-img-1","activeAudioId":"splash-aud-1"}',
    "life-ledger-android-today-cards-v1": '["habits"]',
    "life-ledger-android-display-v1": '{"fontScale":"large","reducedMotion":true}',
    "life-ledger-android-last-backup": "2026-01-02T03:04:05.000Z",
    "life-ledger-language": "de", "life-ledger-language-preference-set": "true", "life-ledger-theme": "dark", "life-ledger-font": "serif",
    "life-ledger-reminder": '{"enabled":false,"time":"21:00"}',
    "life-ledger-device-profile": '{"name":"条目","avatar":"","frame":{"x":50,"y":50,"zoom":1}}',
    "life-ledger-weather-city": '{"name":"条目","latitude":52.5,"longitude":13.4}',
  },
  stores: {
    media: [media("splash-aud-1", "audio", "audio/mpeg", [73, 68, 51, 4]), media("splash-img-1", "image", "image/jpeg", [255, 216, 1, 255, 217])],
    // The date is filled in with the device's today.
    photos: [{ id: "photo-1", backupId: "photo-1", date: "", bytes: [255, 216, 2, 255, 217], type: "image/jpeg", width: 1, height: 1, createdAt: 1 }],
    insights: [{ id: "insight-1", type: "image/png", blob: [137, 80, 78, 71, 9] }],
    wall1: [picture("wall-1")], wall2: [picture("wall-2")], wall3: [picture("wall-3")],
  },
};

export const STATES = ["used", "cleared-used", "cleared-media", "cleared-empty"];
const NO_RECORD = ["cleared-media", "cleared-empty"];
const empty = () => Object.fromEntries(Object.keys(STORES).map(name => [name, []]));

// What is written into the old build for one state.
export function seedFor(state, now = Date.now()) {
  if (state === "cleared-empty") return { record: null, keys: {}, stores: empty() };
  if (state === "cleared-media") return { record: null, keys: {}, stores: SEED.stores };
  // Newer than anything the old build stored itself, so that it is not set aside as an older copy.
  return { ...SEED, record: { ...SEED.record, meta: { ...SEED.record.meta, updatedAt: now } } };
}

// Runs in the page: the app of this repository has rendered the welcome screens, or Today with its scripts done.
// A blank page, or one still loading, has neither.
export function appStarted() {
  return Boolean(document.querySelector("main.welcome")
    || (document.readyState === "complete" && window.LifeLedgerTodayWidgets && document.querySelector(".ll-android-nav")));
}

// The same for the old builds that are seeded. 6d2c061 sets LifeLedgerUI after its last page script (ui/start.js).
// 1c4034e has no such object: its Android face publishes the core at the end of app.js, and writes the tab names
// once the core is there and the launch quote is gone.
export function oldAppStarted() {
  if (document.readyState !== "complete" || !window.LifeLedgerTodayWidgets) return false;
  return Boolean(window.LifeLedgerUI
    || (window.LifeLedgerAndroidCore && document.querySelector("#androidBottomNav .a-nav-label")?.textContent));
}

// Every difference between two snapshots, as lines; none means the upgrade kept everything.
export function compare(before, after) {
  const out = [];
  const blank = NO_RECORD.includes(before.state);
  if (!after.started) out.push("the app did not finish starting");
  if (blank) {
    if (before.record) out.push("the old build has a record");
    if (!after.welcome) out.push("the welcome screen is not shown");
    if (after.record) out.push("a record appeared");
  } else {
    if (!before.record) out.push("the snapshot has no record");
    if (after.welcome) out.push("the welcome screen is shown");
    if (!after.record) out.push("no record");
  }
  for (const key of new Set([...Object.keys(before.record || {}), ...Object.keys(after.record || {})])) {
    if (!isDeepStrictEqual(before.record?.[key], after.record?.[key])) out.push(`record.${key} differs`);
  }
  for (const key of [...KEPT_KEYS, ...PREF_KEYS]) if (before.keys[key] !== after.keys[key]) out.push(`${key}: ${before.keys[key]} -> ${after.keys[key]}`);
  for (const name of Object.keys(STORES)) if (!isDeepStrictEqual(before.stores[name], after.stores[name])) out.push(`${name} differs`);
  return out;
}

// What the old build did not take over from the seed: with any of it missing, a later comparison proves nothing.
export function notSeeded(seed, taken) {
  const out = [];
  if (!seed.record && taken.record) out.push("a record that must not be there");
  if (seed.record && !isDeepStrictEqual(taken.record?.habits.map(item => item.id), seed.record.habits.map(item => item.id))) out.push("habits");
  if (seed.record && !isDeepStrictEqual(taken.record?.focusSettings?.customTopics, seed.record.focusSettings.customTopics)) out.push("customTopics");
  // The old app may rewrite a value in its own form (the splash marks the day it was shown): it only has to be there.
  for (const key of Object.keys(seed.keys)) if (taken.keys[key] == null) out.push(key);
  for (const name of Object.keys(STORES)) if (!isDeepStrictEqual(taken.stores[name], seed.stores[name])) out.push(name);
  return out;
}

// Runs in the app's page: writes the seed (when given), then reads everything the comparison needs.
export async function inPage({ seed, keys, recordKey, stores }) {
  const done = request => new Promise((ok, fail) => { request.onsuccess = () => ok(request.result); request.onerror = () => fail(request.error); });
  const open = (name, store, index) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const made = request.result.createObjectStore(store, { keyPath: "id" });
      if (index) made.createIndex(index, index);
    };
    return done(request);
  };
  const exists = async name => (await indexedDB.databases()).some(db => db.name === name);
  if (seed) {
    if (seed.record) localStorage.setItem(recordKey, JSON.stringify(seed.record));
    for (const [key, value] of Object.entries(seed.keys)) localStorage.setItem(key, value);
    const today = new Date();
    const day = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map(part => String(part).padStart(2, "0")).join("-");
    for (const [name, [database, store, index]] of Object.entries(stores)) {
      const db = await open(database, store, index);
      const tx = db.transaction(store, "readwrite");
      for (const row of seed.stores[name]) {
        const value = { ...row };
        if (value.date === "") value.date = day;
        if (value.bytes) value.bytes = new Uint8Array(value.bytes).buffer;
        if (value.blob) value.blob = new Blob([new Uint8Array(value.blob)], { type: value.type });
        tx.objectStore(store).put(value);
      }
      await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onerror = () => fail(tx.error); });
      db.close();
    }
  }
  // The new app moves the record to IndexedDB; the old one keeps it in localStorage (or there already).
  let raw = localStorage.getItem(recordKey);
  if (await exists("life-ledger-store")) {
    const db = await open("life-ledger-store", "kv");
    raw = (await done(db.transaction("kv").objectStore("kv").get(recordKey))) ?? raw;
    db.close();
  }
  const found = {};
  for (const [name, [database, store, index]] of Object.entries(stores)) {
    found[name] = [];
    if (!await exists(database)) continue;
    const db = await open(database, store, index);
    for (const row of await done(db.transaction(store).objectStore(store).getAll())) {
      const value = { ...row };
      if (value.bytes) value.bytes = [...new Uint8Array(value.bytes)];
      if (value.blob) value.blob = [...new Uint8Array(await value.blob.arrayBuffer())];
      found[name].push(value);
    }
    db.close();
  }
  return {
    record: raw ? JSON.parse(raw) : null,
    keys: Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
    stores: found,
    welcome: Boolean(document.querySelector("main.welcome")),
    marker: localStorage.getItem("life-ledger-local-edition"),
  };
}
export const pageArgs = seed => ({ seed, keys: [...KEPT_KEYS, ...PREF_KEYS], recordKey: RECORD_KEY, stores: STORES });

const adb = (...args) => execFileSync(process.env.ADB || "adb", args, { encoding: "utf8" });

// Starts the app afresh and runs `work` in its WebView.
async function withApp(work) {
  const { playwrightRoot } = await import("../tests/playwright-resolve.mjs");
  const { _android } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  // Before the device is opened: connected right after a force-stop, it may hand out the page that was just killed.
  adb("shell", "am", "force-stop", PKG);
  await new Promise(done => setTimeout(done, 1000));
  adb("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1");
  const devices = await _android.devices();
  const device = process.env.ANDROID_SERIAL ? devices.find(item => item.serial() === process.env.ANDROID_SERIAL) : devices[0];
  if (!device) throw new Error("no device");
  try {
    const page = await (await device.webView({ pkg: PKG })).page();
    await page.waitForLoadState("domcontentloaded");
    await page.waitForTimeout(5000); // the app loads its scripts and, on a first start, moves the record
    return await work(page);
  } finally {
    await device.close();
  }
}

const read = (page, seed) => page.evaluate(inPage, pageArgs(seed));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, snapshot, apk] = process.argv.slice(2);
  if (command === "seed" && snapshot) {
    const state = apk || "used";
    if (!STATES.includes(state)) throw new Error(`unknown state ${state}: ${STATES.join(", ")}`);
    const seed = seedFor(state);
    // Both waits throw, and so fail the seed, when the old build never comes up.
    const started = page => page.waitForFunction(oldAppStarted, null, { timeout: 60_000 });
    await withApp(async page => {
      await started(page);
      if (state !== "used") {
        // The old build's own "clear local data"; it reloads by itself.
        const reloaded = page.waitForEvent("load", { timeout: 60_000 });
        await page.evaluate(() => void setTimeout(() => window.LifeLedgerAndroidCore.clearAllLocalData(), 300));
        await reloaded;
        await started(page);
        await page.waitForTimeout(8000);
      }
      await read(page, seed);
      // Let the old app reload, save what it saves, and go to the background before it is stopped: without this the
      // main record may not be on disk and the comparison proves nothing.
      await page.reload();
      await started(page);
      await page.waitForTimeout(12_000);
      adb("shell", "input", "keyevent", "HOME");
      await page.waitForTimeout(2000);
    });
    // Read again after a restart: what the old app itself keeps is what the candidate must keep.
    const taken = { state, ...await withApp(async page => { await started(page); await page.waitForTimeout(2000); return read(page); }) };
    for (const row of taken.stores.photos) row.date = "";
    const missing = notSeeded(seed, taken);
    if (state !== "used" && taken.marker !== "wipe") missing.push("the wipe mark");
    if (state === "cleared-empty") missing.push(...Object.keys(taken.stores).filter(name => taken.stores[name].length).map(name => `${name} not empty`));
    if (missing.length) throw new Error(`the old build did not take: ${missing.join(", ")}`);
    await writeFile(snapshot, JSON.stringify(taken, null, 2));
    console.log(`seeded (${state}) and saved ${snapshot}`);
  } else if (command === "check" && snapshot && apk) {
    const before = JSON.parse(await readFile(snapshot, "utf8"));
    adb("install", "-r", apk);
    const after = await withApp(async page => {
      // A first start takes about 10 s on an emulator. Throws, and so fails the check, when it never comes up.
      await page.waitForFunction(appStarted, null, { timeout: 60_000 });
      return { ...await read(page), started: await page.evaluate(appStarted) };
    });
    for (const row of after.stores.photos) row.date = "";
    const differences = compare(before, after);
    console.log(differences.length ? differences.join("\n") : "upgrade kept every item");
    process.exit(differences.length ? 1 : 0);
  } else throw new Error("usage: android-upgrade-check.mjs seed <snap.json> [state] | check <snap.json> <candidate.apk>");
}
