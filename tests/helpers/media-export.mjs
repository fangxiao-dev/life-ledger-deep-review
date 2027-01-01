// The app in the local editions, web or with the Mac shell, and an export through its dialog. For the browser tests.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { hasPlaywright, playwrightRoot } from "../playwright-resolve.mjs";

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const shell = read("desktop/mac/shell.js"), shellCss = read("desktop/mac/shell.css");

export const loaded = async page => { await page.evaluate(() => window.LifeLedgerStateStore?.ready); await page.locator(".main-nav > .nav-item").first().waitFor({ state: "attached" }); };
// The Mac shell puts its own dialogs in place of these, so a test sets them again.
export const answerYes = page => page.evaluate(() => { window.alerts = []; window.appConfirm = async () => true; window.appAlert = async text => { window.alerts.push(text); }; });

// Starts the static server for this test file. both(name, run): run(open, mac) once per edition, where open() is a
// page of a browser profile of its own; open(context) is a second window of the same profile.
export function localEditions(port) {
  const base = `http://127.0.0.1:${port}/index.html?mode=local`;
  let server;
  before(async () => {
    server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: new URL("../../public", import.meta.url), stdio: "ignore" });
    for (let i = 0; i < 100 && !await fetch(base).then(r => r.ok, () => false); i++) await new Promise(done => setTimeout(done, 100));
  });
  after(() => server.kill("SIGTERM"));
  return function both(name, run) {
    for (const mac of [false, true]) test(`${name} (${mac ? "Mac shell" : "web"})`, { skip: !hasPlaywright, timeout: 60000 }, async () => {
      const pw = await import(join(playwrightRoot, "index.mjs")), made = [];
      const open = async context => {
        if (!context) {
          // Not a private window: WebKit keeps no Blobs in IndexedDB there, and the app's own window is not one.
          const profile = mkdtempSync(join(tmpdir(), "ll-export-"));
          context = await pw[mac ? "webkit" : "chromium"].launchPersistentContext(profile, { headless: true, viewport: { width: 1440, height: 900 } });
          made.push([context, profile]);
          await context.addInitScript(() => {
            if (!localStorage.getItem("life-ledger-language")) for (const [key, value] of Object.entries({ "life-ledger-language": "en", "life-ledger-demo-dismissed-v1": "1", "life-ledger-today-cards-onboarding-dismissed": "1" })) localStorage.setItem(key, value);
          });
          if (mac) await context.addInitScript(({ shell, shellCss }) => {
            window.__TAURI__ = { core: { invoke: async () => null }, event: { listen: async () => () => {} }, app: { getVersion: async () => "3.1.2" }, window: { getCurrentWindow: () => ({ show: async () => {}, isFullscreen: async () => false }) } };
            new Function(shell)();
            document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = shellCss; document.head.append(s); });
          }, { shell, shellCss });
        }
        const page = await context.newPage();
        await page.goto(base);
        await loaded(page);
        await answerYes(page);
        return page;
      };
      try { await run(open, mac); }
      finally { for (const [context, profile] of made) { await context.close(); rmSync(profile, { recursive: true, force: true }); } }
    });
  };
}

export async function startExport(page) {
  await page.evaluate(() => LifeLedgerPage.openBackupDialog("export"));
  await page.locator("#includePhotos").check();
  await page.locator("#exportConfirm").click();
}
// The downloaded file of a "with photos" export of all history.
export async function exportAll(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), startExport(page)])
    .catch(async error => { throw new Error(`${error.message}\nThe app said: ${await page.evaluate(() => window.alerts)}`); });
  return { name: download.suggestedFilename(), buffer: readFileSync(await download.path()) };
}
// The names of the temporary files in the browser's private file system.
export const temporary = page => page.evaluate(async () => {
  try {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("life-ledger-export"), names = [];
    for await (const name of folder.keys()) names.push(name);
    return names;
  } catch (error) { if (error.name === "NotFoundError") return []; throw error; }
});
