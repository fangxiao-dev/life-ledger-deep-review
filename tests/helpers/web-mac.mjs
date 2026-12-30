// The Web build at phone width, as is or with the Mac shell injected (tests/shared-web-mac*.browser.test.mjs).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { playwrightRoot } from "../playwright-resolve.mjs";
import { serve } from "./static-server.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SHELL = { js: readFileSync(join(repoRoot, "desktop/mac/shell.js"), "utf8"), css: readFileSync(join(repoRoot, "desktop/mac/shell.css"), "utf8") };

function macShell({ js, css }) {
  window.__TAURI__ = {
    core: { invoke: async () => null },
    event: { listen: async () => () => {} },
    window: { getCurrentWindow: () => ({ show: async () => {}, isFullscreen: async () => false }) },
    app: { getVersion: async () => "3.1.0" },
  };
  new Function(js)();
  document.addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
  });
}

// `init` runs in the page before the app, after the language is set.
export async function onPhone(mac, run, init) {
  const server = await serve(join(repoRoot, "public"));
  const pw = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  // "chromium" channel: the full browser, so no separate headless shell is needed.
  const browser = await (mac ? pw.webkit.launch({ headless: true }) : pw.chromium.launch({ headless: true, channel: "chromium" }));
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    if (mac) await context.addInitScript(macShell, SHELL);
    await context.addInitScript(() => localStorage.setItem("life-ledger-language", "zh"));
    if (init) await context.addInitScript(init);
    // The style sheet asks Google Fonts; a slow answer there must not decide how long a test takes.
    await context.route(url => url.hostname !== "127.0.0.1", route => route.fulfill({ contentType: "text/css", body: "" }));
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.url}/index.html?mode=local`, { waitUntil: "load" });
    await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
}
