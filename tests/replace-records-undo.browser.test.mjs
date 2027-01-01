// More of what holds for every replacement of the records: undo, its questions, and files that are refused. Everything
// is fictional.
import assert from "node:assert/strict";
import { DAY_FILE, FILE, WRITE, base, both, noteOn, open, read, reload, restoreFile, undoRestore, update } from "./helpers/sample-page.mjs";

const LOCAL = `${base}?mode=local`;

both("an older data core from a cache: undo and clearing change nothing and ask to reload", async page => {
  await open(page, LOCAL);
  await update(page, WRITE);
  await restoreFile(page, { ...DAY_FILE, scope: "all" });
  const stored = () => page.evaluate(async () => { await LifeLedgerStateStore.flush(); return JSON.stringify(LifeLedgerStateStore.keys().sort().map(key => [key, LifeLedgerStateStore.getItem(key)])); });
  const before = await stored();
  await page.evaluate(() => {
    window.LifeLedgerCore = { ...LifeLedgerCore, restore: undefined };
    LifeLedgerPage.page.coreCloud = { ...LifeLedgerPage.page.coreCloud, pause: undefined, resume: undefined };
    LifeLedgerPage.openBackupDialog("import");
  });
  for (const button of ["#undoRestore", "#settingsClearLocal"]) {
    const said = await page.evaluate(button => new Promise(done => { window.appConfirm = async () => true; window.appAlert = async text => done(text); document.querySelector(button).click(); }), button);
    assert.match(said, /just updated: reload the page first/, button);
    assert.equal(await page.evaluate(() => document.body.inert), false);
  }
  assert.equal(await stored(), before);
  await reload(page);
  await undoRestore(page);
  assert.equal((await read(page)).mine, "My own example");
});

both("a restore and its undo keep when each record changed, also after the reload", async page => {
  await open(page, LOCAL);
  // Written long ago, so that anything stamped with now would show.
  await page.evaluate(change => {
    const { now } = Date;
    Date.now = () => Date.parse("2025-01-01T10:00:00Z");
    LifeLedgerData.update(new Function("data", change));
    Date.now = now;
  }, WRITE);
  const times = () => page.evaluate(() => LifeLedgerData.read().times);
  const before = await times();
  assert.ok(before.logs["2020-01"]["-01"].note);
  const same = { "2020-01-01": { completed: [], note: "My own example" } };
  await restoreFile(page, { scope: "all", data: { habits: [], logs: { ...same, ...DAY_FILE.data.logs } } });
  await reload(page);
  const restored = await times();
  assert.deepEqual([restored.logs["2020-01"], restored.logs["2020-02"]], [before.logs["2020-01"], undefined]);
  await undoRestore(page);
  await reload(page);
  assert.deepEqual(await times(), before);
});

both("Undo asks and does nothing on no; when its write fails, the settings are back too", async page => {
  await open(page, LOCAL);
  await update(page, WRITE);
  await page.evaluate(() => { localStorage.setItem("life-ledger-theme", "dark"); });
  await restoreFile(page, { ...DAY_FILE, scope: "all", preferences: { version: 1, values: { theme: "light" } } });
  await page.evaluate(() => {
    window.asked = [];
    window.appConfirm = async text => { asked.push(text); return asked.length > 1; };
    LifeLedgerPage.openBackupDialog("import");
  });
  await page.locator("#undoRestore").click();
  await page.waitForTimeout(300);
  assert.match(await page.evaluate(() => asked.join()), /Changes made since then.*are undone too.*name or photo changed since then stays/);
  assert.equal(await noteOn(page, "2020-02-02"), "From the backup");
  const said = await page.evaluate(() => new Promise(done => {
    window.appAlert = async text => done(text);
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.transaction.db.name !== "life-ledger-store") return put.apply(this, args);
      IDBObjectStore.prototype.put = put;
      this.transaction.abort();
    };
    document.querySelector("#undoRestore").click();
  }));
  assert.match(said, /could not be undone/);
  assert.deepEqual([await page.evaluate(() => localStorage.getItem("life-ledger-theme")), await noteOn(page, "2020-02-02")], ["light", "From the backup"]);
  await undoRestore(page);
  assert.deepEqual([await page.evaluate(() => localStorage.getItem("life-ledger-theme")), (await read(page)).mine], ["dark", "My own example"]);
});

both("an undo copy that cannot be read is removed only on yes", async page => {
  await open(page, LOCAL);
  await update(page, WRITE);
  await page.evaluate(async () => {
    LifeLedgerStateStore.setItem("life-ledger-restore-safety-v1", "{broken");
    await LifeLedgerStateStore.flush();
  });
  const press = answer => page.evaluate(answer => {
    window.asked = [];
    window.appConfirm = async text => { asked.push(text); return answer; };
    LifeLedgerPage.openBackupDialog("import");
    document.querySelector("#undoRestore").click();
  }, answer);
  const copy = () => page.evaluate(() => LifeLedgerStateStore.getItem("life-ledger-restore-safety-v1"));
  await press(false);
  await page.waitForTimeout(300);
  assert.match(await page.evaluate(() => asked.join()), /cannot be read.*current records stay.*restore again only after/);
  assert.equal(await copy(), "{broken");
  await press(true);
  await page.locator("#undoRestore").waitFor({ state: "hidden" });
  assert.deepEqual([await copy(), (await read(page)).mine], [null, "My own example"]);
});

both("a file is not restored while another window's restore can still be undone", async page => {
  await open(page, LOCAL);
  await update(page, WRITE);
  await page.evaluate(() => LifeLedgerPage.openBackupDialog("import"));
  await page.locator("#importFile").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(FILE)) });
  await page.locator("#restoreImport").waitFor();
  const said = await page.evaluate(() => new Promise(done => {
    window.appAlert = async text => done(text);
    window.appConfirm = async () => { LifeLedgerStateStore.setItem("life-ledger-restore-safety-v1", '{"example":1}'); return true; }; // while the question is open
    document.querySelector("#restoreImport").click();
  }));
  assert.match(said, /Undo the previous restore/);
  await page.evaluate(() => LifeLedgerStateStore.flush());
  await reload(page);
  assert.deepEqual([(await read(page)).mine, await noteOn(page, "2020-02-02")], ["My own example", undefined]);
  assert.equal(await page.evaluate(() => LifeLedgerStateStore.getItem("life-ledger-restore-safety-v1")), '{"example":1}');
});

both("the export part says that older versions cannot open the file, and a newer file is refused as newer", async page => {
  await open(page, LOCAL);
  await update(page, WRITE);
  for (const [lang, text] of [["zh", /旧版应用打不开/], ["en", /Older versions of the app cannot open it/], ["de", /Ältere App-Versionen können sie nicht öffnen/]]) {
    await page.setViewportSize({ width: 412, height: 915 });
    await page.evaluate(lang => localStorage.setItem("life-ledger-language", lang), lang);
    await reload(page);
    await page.evaluate(() => LifeLedgerPage.openBackupDialog("export"));
    assert.match(await page.locator("#exportSectionHelp").textContent(), text);
    const button = page.locator("#exportForm footer button").last();
    const whole = () => button.evaluate(node => {
      const box = node.getBoundingClientRect(), dialog = node.closest("dialog"), around = dialog.getBoundingClientRect();
      return box.height > 0 && box.top >= around.top && box.bottom <= around.bottom && box.left >= 0 && box.right <= innerWidth && dialog.scrollWidth <= dialog.clientWidth;
    });
    assert.equal(await whole(), true, `${lang}: the export button shows without scrolling`);
    await page.setViewportSize({ width: 320, height: 568 });
    await button.scrollIntoViewIfNeeded();
    assert.equal(await whole(), true, `${lang}: a small screen scrolls to it`);
  }
  await page.locator("#backupImportTab").click();
  await page.locator("#importFile").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...FILE, schemaVersion: 99 })) });
  await page.locator("#importError").waitFor();
  assert.match(await page.locator("#importError").textContent(), /neueren Version von Life Ledger.*Es wurde nichts geändert/);
  assert.equal(await page.locator("#restoreImport").isVisible(), false);
  assert.equal((await read(page)).mine, "My own example");
});
