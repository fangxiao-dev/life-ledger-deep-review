// Upgrade check for the Android package (spec 2.1): records of an old build must read back unchanged in a candidate.
// Both builds use the test application id and the same signing key, and must be debuggable (WebView devtools).
//   1. adb install <old.apk>                                    (1c4034e or 6d2c061, built by hand)
//   2. node scripts/android-upgrade-check.mjs seed <snap.json>  writes made-up data into it and reads it back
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

const habit = { id: "h-a", name: "习惯 A", icon: "target", color: "sage", active: true,
  versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", scheduleTime: "", periodTarget: null, countsTowardDaily: true, effectiveDate: "2026-01-01" }] };
export const SEED = {
  record: {
    habits: [habit], logs: { "2026-01-02": { completed: ["h-a"], mood: "平静", moodReason: "", note: "条目 1" } },
    focusSettings: { preset: "classic", focusMinutes: 25, breakMinutes: 5, defaultTopic: "", sound: true, notify: true, wakeLock: true, customTopics: ["条目 1", "条目 2"] },
    meta: { updatedAt: 1765100000000, starterPackVersion: 2 },
  },
  keys: {
    "life-ledger-android-splash-v1": '{"enabled":true}',
    "life-ledger-android-today-cards-v1": '["habits"]',
    "life-ledger-android-display-v1": '{"fontScale":"large","reducedMotion":true}',
    "life-ledger-android-last-backup": "2026-01-02T03:04:05.000Z",
  },
  media: [{ id: "fixture", text: "条目" }],
};

// Every difference between two snapshots, as lines; none means the upgrade kept everything.
export function compare(before, after) {
  const out = [];
  if (after.welcome) out.push("the welcome screen is shown");
  for (const key of new Set([...Object.keys(before.record || {}), ...Object.keys(after.record || {})])) {
    if (!isDeepStrictEqual(before.record?.[key], after.record?.[key])) out.push(`record.${key} differs`);
  }
  if (!after.record) out.push("no record");
  for (const key of KEPT_KEYS) if (before.keys[key] !== after.keys[key]) out.push(`${key}: ${before.keys[key]} -> ${after.keys[key]}`);
  if (!isDeepStrictEqual(before.media, after.media)) out.push("splash media differs");
  return out;
}

// Runs in the app's page: writes the seed (when given), then reads everything the comparison needs.
async function inPage({ seed, keptKeys, recordKey }) {
  const done = request => new Promise((ok, fail) => { request.onsuccess = () => ok(request.result); request.onerror = () => fail(request.error); });
  const open = (name, store, options) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store, options);
    return done(request);
  };
  const exists = async name => (await indexedDB.databases()).some(db => db.name === name);
  if (seed) {
    localStorage.setItem(recordKey, JSON.stringify(seed.record));
    for (const [key, value] of Object.entries(seed.keys)) localStorage.setItem(key, value);
    const media = await open("life-ledger-splash-media", "media", { keyPath: "id" });
    const tx = media.transaction("media", "readwrite");
    for (const item of seed.media) tx.objectStore("media").put({ id: item.id, blob: new Blob([item.text]) });
    await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onerror = () => fail(tx.error); });
    media.close();
  }
  // The new app moves the record to IndexedDB; the old one keeps it in localStorage (or there already).
  let raw = localStorage.getItem(recordKey);
  if (await exists("life-ledger-store")) {
    const db = await open("life-ledger-store", "kv");
    raw = (await done(db.transaction("kv").objectStore("kv").get(recordKey))) ?? raw;
    db.close();
  }
  const media = [];
  if (await exists("life-ledger-splash-media")) {
    const db = await open("life-ledger-splash-media", "media", { keyPath: "id" });
    for (const item of await done(db.transaction("media").objectStore("media").getAll())) {
      media.push({ id: item.id, text: item.blob ? await item.blob.text() : JSON.stringify(item) });
    }
    db.close();
  }
  return {
    record: raw ? JSON.parse(raw) : null,
    keys: Object.fromEntries(keptKeys.map(key => [key, localStorage.getItem(key)])),
    media,
    welcome: Boolean(document.querySelector("main.welcome")),
  };
}

const adb = (...args) => execFileSync(process.env.ADB || "adb", args, { encoding: "utf8" });

// Starts the app afresh and runs `work` in its WebView.
async function withApp(work) {
  const { playwrightRoot } = await import("../tests/playwright-resolve.mjs");
  const { _android } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  const devices = await _android.devices();
  const device = process.env.ANDROID_SERIAL ? devices.find(item => item.serial() === process.env.ANDROID_SERIAL) : devices[0];
  if (!device) throw new Error("no device");
  try {
    adb("shell", "am", "force-stop", PKG);
    adb("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1");
    const page = await (await device.webView({ pkg: PKG })).page();
    await page.waitForLoadState("domcontentloaded");
    await page.waitForTimeout(5000); // the app loads its scripts and, on a first start, moves the record
    return await work(page);
  } finally {
    await device.close();
  }
}

const read = (page, seed) => page.evaluate(inPage, { seed, keptKeys: KEPT_KEYS, recordKey: RECORD_KEY });

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, snapshot, apk] = process.argv.slice(2);
  if (command === "seed" && snapshot) {
    const taken = await withApp(async page => {
      await read(page, SEED);
      // Read again after a reload: what the old app itself keeps is what the candidate must keep.
      await page.reload();
      await page.waitForTimeout(5000);
      return read(page);
    });
    await writeFile(snapshot, JSON.stringify(taken, null, 2));
    console.log(`seeded and saved ${snapshot}`);
  } else if (command === "check" && snapshot && apk) {
    const before = JSON.parse(await readFile(snapshot, "utf8"));
    adb("install", "-r", apk);
    const differences = compare(before, await withApp(page => read(page)));
    console.log(differences.length ? differences.join("\n") : "upgrade kept every item");
    process.exit(differences.length ? 1 : 0);
  } else throw new Error("usage: android-upgrade-check.mjs seed <snap.json> | check <snap.json> <candidate.apk>");
}
