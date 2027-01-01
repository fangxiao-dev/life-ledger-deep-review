// A bundle with every kind of media, restored in the running app with its real IndexedDB, as the web page and with the
// Mac shell, and compared item by item. All records and media are fictional.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { bundleFile, dayPhoto, hash, media, uuid, wallItem } from "./helpers/media-bundle.mjs";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";

const port = 5363;
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const shell = read("desktop/mac/shell.js"), shellCss = read("desktop/mac/shell.css");

const SAME = media("image/jpeg", 99); // the same bytes on two walls, under two ids
const ITEMS = [
  dayPhoto(1), dayPhoto(2, { date: "2026-08-13", contentType: "image/png", content: media("image/png", 2) }),
  wallItem(11, "wall", { content: SAME }),
  wallItem(12, "wall2", { content: SAME, x: 0, y: 100 }),
  wallItem(13, "wall3", { name: "clip.mp4", contentType: "video/mp4", content: media("video/mp4", 13, 200_000) }),
  { id: uuid(21), date: "__insight__", contentType: "image/png", content: media("image/png", 21) },
  { id: "img-1", backupId: "img-1", date: "__splash_image__", name: "Example scene.png", contentType: "image/png", createdAt: 7, content: media("image/png", 30) },
  { id: "aud-1", backupId: "aud-1", date: "__splash_audio__", name: "Example tune.mp3", contentType: "audio/mpeg", createdAt: 9, content: media("audio/mpeg", 31) },
];
// [where, id, name, type, time, x, y, hash], written out by hand from the items above.
const EXPECTED = [
  ["day 2026-08-12", "local-abc-1", null, "image/jpeg", 101, null, null, hash(media("image/jpeg", 1))],
  ["day 2026-08-13", "local-abc-2", null, "image/png", 102, null, null, hash(media("image/png", 2))],
  ["wall", uuid(11), "w11.jpg", "image/jpeg", 211, 10, 90, hash(SAME)],
  ["wall2", uuid(12), "w12.jpg", "image/jpeg", 212, 0, 100, hash(SAME)],
  ["wall3", uuid(13), "clip.mp4", "video/mp4", 213, 10, 90, hash(media("video/mp4", 13, 200_000))],
  ["insight", uuid(21), null, "image/png", null, null, null, hash(media("image/png", 21))],
  ["splash", "aud-1", "Example tune.mp3", "audio/mpeg", 9, null, null, hash(media("audio/mpeg", 31))],
  ["splash", "img-1", "Example scene.png", "image/png", 7, null, null, hash(media("image/png", 30))],
];
const byPlace = rows => rows.map(row => row.join("|")).sort();

const stored = page => page.evaluate(async () => {
  const hex = async data => [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map(b => b.toString(16).padStart(2, "0")).join("");
  const all = (name, store) => new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => request.transaction.abort(); // never create one here
    request.onerror = () => resolve([]);
    request.onsuccess = () => { const rows = request.result.transaction(store).objectStore(store).getAll(); rows.onsuccess = () => { request.result.close(); resolve(rows.result); }; rows.onerror = reject; };
  });
  const out = [];
  for (const row of await all("life-ledger-photos", "photos")) out.push([`day ${row.date}`, row.backupId, null, row.type, row.createdAt, null, null, await hex(row.bytes)]);
  for (const [wall, suffix] of [["wall", ""], ["wall2", "-2"], ["wall3", "-3"]]) {
    for (const row of await all("life-ledger-wall" + suffix, "photos")) out.push([wall, row.id, row.name, row.type, row.created, row.x, row.y, await hex(await row.blob.arrayBuffer())]);
  }
  for (const row of await all("life-ledger-insights", "images")) out.push(["insight", row.id, null, row.blob.type, null, null, null, await hex(await row.blob.arrayBuffer())]);
  for (const row of await all("life-ledger-splash-media", "media")) out.push(["splash", row.id, row.name, row.contentType, row.createdAt, null, null, await hex(row.bytes)]);
  return out;
});

let server;
before(async () => {
  server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: new URL("../public", import.meta.url), stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${port}/index.html`).then(r => r.ok, () => false)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("test server did not start");
});
after(() => server.kill("SIGTERM"));

const loaded = async page => { await page.evaluate(() => window.LifeLedgerStateStore?.ready); await page.locator(".main-nav > .nav-item").first().waitFor({ state: "attached" }); };

for (const mac of [false, true]) test(`every kind comes back as it was, and a restore after its undo adds nothing (${mac ? "Mac shell" : "web"})`, { skip: !hasPlaywright, timeout: 60000 }, async () => {
  const pw = await import(join(playwrightRoot, "index.mjs"));
  // Not a private window: WebKit keeps no Blobs in IndexedDB there, and the app's own window is not one.
  const profile = mkdtempSync(join(tmpdir(), "ll-media-"));
  const context = await pw[mac ? "webkit" : "chromium"].launchPersistentContext(profile, { headless: true, viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.alerts = [];
      window.appConfirm = async () => true;
      window.appAlert = async text => { window.alerts.push(text); };
      if (!localStorage.getItem("life-ledger-language")) for (const [key, value] of Object.entries({ "life-ledger-language": "en", "life-ledger-demo-dismissed-v1": "1", "life-ledger-today-cards-onboarding-dismissed": "1" })) localStorage.setItem(key, value);
    });
    if (mac) await page.addInitScript(({ shell, shellCss }) => {
      window.__TAURI__ = { core: { invoke: async () => null }, event: { listen: async () => () => {} }, app: { getVersion: async () => "3.1.2" }, window: { getCurrentWindow: () => ({ show: async () => {}, isFullscreen: async () => false }) } };
      new Function(shell)();
      document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = shellCss; document.head.append(s); });
    }, { shell, shellCss });
    await page.goto(`http://127.0.0.1:${port}/index.html?mode=local`);
    await loaded(page);
    const file = await bundleFile(ITEMS, { wall: 1 });
    for (let round = 0; round < 2; round++) {
      // Only one restore waits for its undo at a time: the first one is undone, as a user does, before the second.
      if (round) {
        await page.evaluate(() => { window.appConfirm = async () => true; LifeLedgerPage.openBackupDialog("import"); });
        await Promise.all([page.waitForEvent("load"), page.locator("#undoRestore").click()]);
        await loaded(page);
        assert.equal(await page.evaluate(() => LifeLedgerData.read().logs["2026-02-02"]), undefined);
        assert.deepEqual(byPlace(await stored(page)), byPlace(EXPECTED), "undo deletes no media");
      }
      // The Mac shell puts its own dialogs in place of the ones above.
      await page.evaluate(() => { window.appConfirm = async () => true; window.appAlert = async text => { window.alerts.push(text); }; LifeLedgerPage.openBackupDialog("import"); });
      await page.locator("#importFile").setInputFiles(file);
      await page.locator("#restoreImport").waitFor({ state: "visible" });
      assert.deepEqual(await page.locator(".import-contents").allTextContents(), [
        "In the file: day photos: 2 · photo wall items: 3 · insight pictures: 1 · quote pictures and music: 2",
        "Missing from the file: photo wall items: 1",
      ]);
      await Promise.all([page.waitForEvent("load"), page.locator("#restoreImport").click()])
        .catch(async error => { throw new Error(`${error.message}\nThe app said: ${await page.evaluate(() => window.alerts)}`); });
      await loaded(page);
      assert.deepEqual(byPlace(await stored(page)), byPlace(EXPECTED));
      assert.deepEqual(await page.evaluate(() => window.alerts), []);
      assert.equal(await page.evaluate(() => LifeLedgerData.read().logs["2026-02-02"].note), "restored");
      assert.equal(await page.evaluate(() => LifeLedgerData.read().wallMedia), undefined, "local editions keep no wall list");
    }
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
