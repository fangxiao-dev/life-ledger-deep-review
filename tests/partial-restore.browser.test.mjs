// A month file restored through the dialog over ordinary records (#134): as the web page (Chromium) and with the Mac
// shell (WebKit), the question answered by the browser's own confirm or by the shell's sheet. All text is fictional.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const shell = read("desktop/mac/shell.js"), shellCss = read("desktop/mac/shell.css"), base = "http://127.0.0.1:5357/index.html?mode=local";

let server;
before(async () => {
  server = spawn("python3", ["-m", "http.server", "5357", "--bind", "127.0.0.1"], { cwd: new URL("../public", import.meta.url), stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base).then(r => r.ok, () => false)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("test server did not start");
});
after(() => server.kill("SIGTERM"));

const goal = (id, text, completed = false) => ({ id, text, completed });
const MINE = { reviews: { "2026-03": "My month" }, weeklyOutputs: { "2026-W10": "My week" }, weeklyGoals: { "2026-W10": [goal("a", "Mine", true)] } };
const FILE = {
  format: "life-ledger-backup", schemaVersion: 4, scope: "month", exportedAt: "2026-12-26T12:00:00.000Z",
  data: { habits: [], logs: {}, reviews: { "2026-03": "File month" }, weeklyOutputs: { "2026-W10": "File week" }, weeklyGoals: { "2026-W10": [goal("a", "Before"), goal("b", "Missing here")] } },
};
const ADDED = { reviews: { "2026-03": "My month\n\nFile month" }, weeklyOutputs: { "2026-W10": "My week\n\nFile week" }, weeklyGoals: { "2026-W10": [goal("a", "Mine", true), goal("b", "Missing here")] } };

const records = page => page.evaluate(() => { const { reviews, weeklyOutputs, weeklyGoals } = LifeLedgerData.read(); return { reviews, weeklyOutputs, weeklyGoals }; });
const openDialog = page => page.evaluate(() => LifeLedgerPage.openBackupDialog("import"));
const closed = page => page.locator("#exportDialog").waitFor({ state: "hidden" });
async function restore(page) {
  await openDialog(page);
  await page.locator("#importFile").setInputFiles({ name: "month.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(FILE)) });
  await page.locator("#restoreImport").click();
  await closed(page); // the dialog closes once the restore is done
}

for (const mac of [false, true]) test(`a restored month adds to reviews and goals and overwrites none (${mac ? "Mac shell" : "web"})`, { skip: !hasPlaywright, timeout: 60000 }, async () => {
  const pw = await import(join(playwrightRoot, "index.mjs")), browser = await pw[mac ? "webkit" : "chromium"].launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("dialog", dialog => dialog.accept());
    await page.addInitScript(() => {
      for (const key of ["life-ledger-demo-dismissed-v1", "life-ledger-ledger-onboarding-dismissed", "life-ledger-today-cards-onboarding-dismissed"]) localStorage.setItem(key, "1");
      localStorage.setItem("life-ledger-language", "en");
    });
    if (mac) await page.addInitScript(({ shell, shellCss }) => {
      window.__TAURI__ = { core: { invoke: async command => command === "ask_confirm" ? true : null }, event: { listen: async () => () => {} }, app: { getVersion: async () => "3.1.2" }, window: { getCurrentWindow: () => ({ show: async () => {}, isFullscreen: async () => false }) } };
      new Function(shell)();
      document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = shellCss; document.head.append(s); });
    }, { shell, shellCss });
    await page.goto(base);
    await page.locator("#homeDayNote").waitFor();
    await page.evaluate(mine => LifeLedgerData.update(data => { Object.assign(data, mine); }), MINE);
    const start = await records(page);
    assert.deepEqual(start, MINE);

    await restore(page);
    assert.deepEqual(await records(page), ADDED);
    await openDialog(page);
    await page.locator("#undoRestore").click();
    await page.locator("#undoRestore").waitFor({ state: "hidden" });
    assert.deepEqual(await records(page), start);
    await page.locator("#exportCancel").click();
    await closed(page);

    await restore(page);
    // No second restore while the copy for Undo is there: drop it, as if the records were kept.
    await page.evaluate(() => LifeLedgerStateStore.removeItem("life-ledger-restore-safety-v1"));
    await restore(page);
    assert.deepEqual(await records(page), ADDED, "the same file again changes nothing");
  } finally { await browser.close(); }
});
