// The app on the local stand-in for the cloud (tests/fakecloud), for restoring media bundles there.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, before } from "node:test";
import { hasPlaywright, playwrightRoot } from "../playwright-resolve.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

export const synced = page => page.waitForFunction(() => LifeLedgerCore.cloud.syncReady() && !LifeLedgerCore.cloud.runtime.state.dirty && !Boolean(LifeLedgerCore.cloud.push.inflight), null, { timeout: 20000 });
export const loaded = async page => { await page.waitForFunction(() => window.LifeLedgerData?.read() && document.querySelector(".main-nav > .nav-item")); await synced(page); };

// Starts the stand-in for this test file and returns { cloudTest, start }.
export function fakeCloud(port) {
  const base = `http://127.0.0.1:${port}/index.html?mode=cloudflare`;
  let cloud, browser;
  before(async () => {
    if (!hasPlaywright) return;
    cloud = spawn("bash", [join(root, "tests/fakecloud/fakecloud.sh"), String(port)], { cwd: root, stdio: "ignore", detached: true });
    for (let i = 0; i < 120 && !await fetch(base).then(r => r.ok, () => false); i++) await new Promise(done => setTimeout(done, 500));
    browser = await (await import(join(playwrightRoot, "index.mjs"))).chromium.launch({ headless: true });
  }, { timeout: 90000 });
  after(async () => { await browser?.close(); if (cloud) try { process.kill(-cloud.pid, "SIGTERM"); } catch { cloud.kill("SIGTERM"); } });
  return {
    cloudTest: (name, run) => test(name, { skip: !hasPlaywright, timeout: 60000 }, run),
    // A browser of its own, signed in and synced.
    async start() {
      const page = await (await browser.newContext()).newPage();
      await page.addInitScript(() => {
        localStorage.setItem("life-ledger-language", "en");
        localStorage.setItem("life-ledger-today-cards-onboarding-dismissed", "1");
        localStorage.setItem("life-ledger-demo-dismissed-v1", "1");
        window.alerts = [];
        window.appConfirm = async () => true;
        window.appAlert = async text => { window.alerts.push(text); };
      });
      await page.goto(base);
      await loaded(page);
      return page;
    },
  };
}

export async function setRecords(page, patch) {
  await page.evaluate(patch => LifeLedgerData.update(data => Object.assign(data, patch)), patch);
  await page.waitForTimeout(600);
  await synced(page);
}
export async function pick(page, file) {
  await page.evaluate(() => { window.alerts = []; LifeLedgerPage.openBackupDialog("import"); });
  await page.locator("#importFile").setInputFiles(file);
  await page.locator("#restoreImport").waitFor({ state: "visible" });
}
export async function restore(page, file) {
  await pick(page, file);
  await Promise.all([page.waitForEvent("load"), page.locator("#restoreImport").click()])
    .catch(async error => { throw new Error(`${error.message}\nThe app said: ${await page.evaluate(() => window.alerts)}`); });
  await loaded(page);
}
export const inCloud = page => page.evaluate(() => fetch("/api/state").then(r => r.json()).then(({ payload }) => ({
  notes: Object.values(payload.logs).map(log => log.note),
  walls: Object.fromEntries(Object.entries(payload.wallMedia || {}).map(([wall, rows]) => [wall, rows.map(row => row.id)])),
})));
export const serverHash = (page, id) => page.evaluate(async id => {
  const response = await fetch(`/api/wall/${id}`);
  if (!response.ok) return response.status;
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", await response.arrayBuffer()))].map(b => b.toString(16).padStart(2, "0")).join("");
}, id);
