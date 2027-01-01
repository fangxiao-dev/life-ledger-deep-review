// A media bundle with the opening quote's pictures and music, restored in the running app, as the web page and with
// the Mac shell. All records and media are fictional.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";

const port = 5351;
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const shell = read("desktop/mac/shell.js"), shellCss = read("desktop/mac/shell.css");
const root = {};
vm.runInNewContext(read("core/media-backup.js"), { window: root, TextEncoder, TextDecoder, Blob, Uint8Array, DataView, JSON, Error, Date });

const bytes = (length, seed) => Uint8Array.from({ length }, (_, i) => (i * 31 + seed) % 256);
const hash = data => createHash("sha256").update(data).digest("hex");
const day = n => ({ id: `p${n}`, backupId: `day-${n}`, date: "2026-08-12", contentType: "image/jpeg", width: 8, height: 6, createdAt: n, content: bytes(200, n) });
const IMAGE = { id: "img-1", backupId: "img-1", date: "__splash_image__", name: "Example scene.png", contentType: "image/png", width: 4, height: 3, createdAt: 7, content: bytes(70_000, 2) };
const AUDIO = { id: "aud-1", backupId: "aud-1", date: "__splash_audio__", contentType: "audio/mpeg", width: 0, height: 0, createdAt: 9, content: bytes(130_000, 3) };
const PHOTOS = [day(1), day(2), day(3), IMAGE, AUDIO];
const HASHES = { "img-1": hash(IMAGE.content), "aud-1": hash(AUDIO.content) };
const habit = { id: "example", name: "Example habit", icon: "book", color: "blue", active: true, versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", countsTowardDaily: true, effectiveDate: "2026-01-01" }] };
const SPLASH = "life-ledger-android-splash-v1";
const backup = {
  format: "life-ledger-backup", schemaVersion: 4, scope: "all", exportedAt: "2026-12-30T12:00:00.000Z",
  data: { habits: [habit], logs: { "2026-08-12": { completed: ["example"], note: "Example day" } }, quoteSettings: { mode: "mixed", items: [{ text: "Example one", source: "" }, { text: "Example two", source: "A. Nobody" }] } },
  preferences: { version: 1, values: { theme: "light", androidSplash: { frequency: "always", musicEnabled: true, activeImageId: "img-1", activeAudioId: "aud-1" } } },
};
async function bundle(photos = PHOTOS) {
  const blob = await root.LifeLedgerMediaBackup.createBundle(backup, photos.map(({ content, ...photo }) => ({ ...photo, url: photo.id })),
    async id => { const photo = photos.find(item => item.id === id); return new Response(new Blob([photo.content], { type: photo.contentType })); });
  return Buffer.from(await blob.arrayBuffer());
}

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

function both(name, run) {
  for (const mac of [false, true]) test(`${name} (${mac ? "Mac shell" : "web"})`, { skip: !hasPlaywright, timeout: 90000 }, async () => {
    const pw = await import(join(playwrightRoot, "index.mjs"));
    const browser = await pw[mac ? "webkit" : "chromium"].launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.route("**/test-splash-media.js", route => route.fulfill({ contentType: "text/javascript", body: read("ui/splash-media.js") }));
      await page.route("**/media-store.js", route => route.fulfill({ contentType: "text/javascript", body: read("ui/media-store.js") })); // what it imports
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
      await page.locator(".main-nav > .nav-item").first().waitFor({ state: "attached" });
      await run(page, mac);
    } finally { await browser.close(); }
  });
}

async function pick(page, buffer) {
  await page.evaluate(() => { window.alerts = []; window.appConfirm = async () => true; window.appAlert = async text => { window.alerts.push(text); }; LifeLedgerPage.openBackupDialog("import"); });
  await page.locator("#importFile").setInputFiles({ name: "example.llmedia", mimeType: "application/octet-stream", buffer });
}
// A restore and its undo load the page again.
async function reloadedBy(page, button) {
  await Promise.all([page.waitForEvent("load"), page.locator(button).click()]);
  await page.evaluate(() => window.LifeLedgerStateStore?.ready);
  await page.locator(".main-nav > .nav-item").first().waitFor({ state: "attached" });
}
async function restore(page, buffer) {
  await pick(page, buffer);
  await reloadedBy(page, "#restoreImport");
}
async function undo(page) {
  await page.evaluate(() => { window.appConfirm = async () => true; LifeLedgerPage.openBackupDialog("import"); });
  await reloadedBy(page, "#undoRestore");
}
const stored = page => page.evaluate(async () => {
  const media = await import("/test-splash-media.js"), hex = async data => [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map(b => b.toString(16).padStart(2, "0")).join("");
  const photos = await new Promise((resolve, reject) => {
    const request = indexedDB.open("life-ledger-photos", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("photos", { keyPath: "id" }).createIndex("date", "date");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { const all = request.result.transaction("photos").objectStore("photos").getAll(); all.onsuccess = () => { request.result.close(); resolve(all.result); }; };
  });
  const rows = await media.list();
  return {
    count: await media.count(), rows: rows.map(({ bytes, ...row }) => row), photos: photos.map(photo => photo.backupId).sort(),
    hashes: Object.fromEntries(await Promise.all(rows.map(async row => [row.id, await hex(row.bytes)]))),
  };
});

both("pictures and music are restored next to three day photos, once, and can be exported again", async page => {
  const before = await page.evaluate(() => LifeLedgerData.read().habits.map(item => item.id));
  for (let round = 0; round < 2; round++) {
    await restore(page, await bundle());
    const now = await stored(page);
    assert.equal(now.count, 2);
    assert.deepEqual(now.hashes, HASHES);
    assert.deepEqual(now.photos, ["day-1", "day-2", "day-3"], "all three day photos fit beside them");
    assert.deepEqual(now.rows, [
      { id: "img-1", kind: "image", name: "Example scene.png", contentType: "image/png", width: 4, height: 3, createdAt: 7 },
      { id: "aud-1", kind: "audio", name: "restored-audio", contentType: "audio/mpeg", width: 0, height: 0, createdAt: 9 },
    ]);
    assert.deepEqual(await page.evaluate(() => window.alerts), []);
    assert.deepEqual(await page.evaluate(() => LifeLedgerData.read().habits.map(item => item.id)), ["example"]);
    assert.equal(JSON.parse(await page.evaluate(key => localStorage.getItem(key), SPLASH)).activeAudioId, "aud-1");
    await undo(page);
    assert.deepEqual(await page.evaluate(() => LifeLedgerData.read().habits.map(item => item.id)), before);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), SPLASH), null, "not set before the restore");
    assert.equal((await stored(page)).count, 2, "undo never deletes media");
  }
  const again = await page.evaluate(async () => {
    const media = await import("/test-splash-media.js");
    const photos = (await media.entries()).map(({ kind, ...row }) => ({ ...row, backupId: row.id, date: `__splash_${kind}__`, read: () => media.read(row.id) }));
    const file = await LifeLedgerMediaBackup.createBundle({ data: {} }, photos);
    await media.remove("img-1");
    return { file: [...new Uint8Array(await file.arrayBuffer())], left: await media.count() };
  });
  const parsed = await root.LifeLedgerMediaBackup.parseBundle(new Blob([Uint8Array.from(again.file)]));
  assert.equal(parsed.manifest.version, 2);
  assert.deepEqual(Object.fromEntries(await Promise.all(parsed.entries.map(async entry => [entry.photo.id, hash(new Uint8Array(await entry.blob.arrayBuffer()))]))), HASHES);
  assert.equal(again.left, 1);
});

both("a damaged or wrongly marked bundle changes nothing", async page => {
  const good = await bundle(), text = good.toString("latin1");
  for (const [bad, said] of [[good.subarray(0, -1), "This photo backup could not be read"],
    [Buffer.from(text.replace('"audio/mpeg"', '"video/mpeg"'), "latin1"), "This photo backup could not be read"],
    [Buffer.from(text.replace('"version":2', '"version":3'), "latin1"), "made by a newer version"]]) {
    assert.notDeepEqual(bad, good);
    const before = await page.evaluate(() => JSON.stringify(LifeLedgerData.read()));
    await pick(page, bad);
    await page.waitForFunction(said => document.querySelector("#exportDialog").innerText.includes(said), said);
    assert.equal(await page.locator("#restoreImport").isVisible(), false);
    assert.equal(await page.evaluate(() => JSON.stringify(LifeLedgerData.read())), before);
    assert.deepEqual([(await stored(page)).count, (await stored(page)).photos.length], [0, 0]);
    await page.evaluate(() => document.querySelector("#exportDialog").close());
  }
});

const FAILURES = {
  "the database does not open": () => {
    const { open } = IDBFactory.prototype;
    IDBFactory.prototype.open = function (name, ...rest) { if (String(name).startsWith("life-ledger-splash-media")) throw new Error("storage refused"); return open.call(this, name, ...rest); };
  },
  // As when the device is full: the write is accepted, then the transaction is given up.
  "the write is given up after it was accepted": () => {
    const { add } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.add = function (value, ...rest) {
      const request = add.call(this, value, ...rest);
      if (this.name === "media") request.addEventListener("success", () => this.transaction.abort());
      return request;
    };
  },
};
for (const [label, sabotage] of Object.entries(FAILURES)) both(`media that cannot be stored stop the restore before the records are replaced: ${label}`, async page => {
  const before = await page.evaluate(() => JSON.stringify(LifeLedgerData.read()));
  await page.evaluate(sabotage);
  await pick(page, await bundle());
  await page.locator("#restoreImport").click();
  await page.waitForFunction(() => window.alerts.length === 1);
  assert.equal(await page.evaluate(() => JSON.stringify(LifeLedgerData.read())), before);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), SPLASH), null);
});

both("mixed quotes: shown by day, offered only while chosen, and kept by Settings", async page => {
  const mode = page.locator("#quoteModeSelect");
  const options = () => mode.locator("option").evaluateAll(list => list.map(option => option.value));
  const settings = async () => { await page.locator("#settingsButton").click(); await mode.waitFor({ state: "visible" }); };
  const close = () => page.evaluate(() => document.querySelector("#settingsDialog").close());
  const quotes = () => page.evaluate(() => LifeLedgerData.read().quoteSettings);
  await settings();
  assert.deepEqual(await options(), ["auto", "custom"]);
  await close();
  await restore(page, await bundle());
  await settings();
  assert.deepEqual([await mode.inputValue(), await options()], ["mixed", ["auto", "custom", "mixed"]]);
  assert.equal(await page.locator("#settingsQuotes").isVisible(), false);
  await mode.dispatchEvent("change");
  assert.deepEqual(await quotes(), backup.data.quoteSettings);
  await page.locator("#settingsDialog .close-settings").click();
  await page.reload();
  await page.locator(".main-nav > .nav-item").first().waitFor({ state: "attached" });
  assert.deepEqual(await quotes(), backup.data.quoteSettings);
  // Day numbers count local days from 1970-01-01; the shell shows the quote of the following day.
  const shown = await page.evaluate(async () => {
    const real = Date, library = LifeLedgerCore.i18n.dailyQuoteLibrary.en, out = [];
    const first = real.UTC(2026, 11, 28) / 86400000; // an even day
    for (let i = 0; i < 6; i++) {
      window.Date = class extends real { constructor(...args) { super(...(args.length ? args : [2026, 11, 27 + i, 12])); } };
      out.push([window.LifeLedgerShellFacts().quoteText, first + i, library[(first + i) % library.length].text]);
    }
    window.Date = real;
    return out;
  });
  const own = ["Example one", "Example two"];
  assert.deepEqual(shown.map(([text]) => text), shown.map(([, n, builtIn]) => (n % 2 ? own[Math.floor(n / 2) % 2] : builtIn)));
  assert.deepEqual([...new Set(shown.filter(([, n]) => n % 2).map(([text]) => text))].sort(), own);
  await settings();
  await mode.selectOption("custom");
  assert.deepEqual(await quotes(), { ...backup.data.quoteSettings, mode: "custom" });
  assert.deepEqual(await options(), ["auto", "custom"]);
});
