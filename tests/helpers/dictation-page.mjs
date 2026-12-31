// The three places with browser dictation, in a real browser as the web page (Chromium) and with the Mac shell (WebKit).
// Speech recognition, the browser's question for the microphone and the window's focus are driven by hand. All records are fictional.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { hasPlaywright, playwrightRoot, openView } from "../playwright-resolve.mjs";

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const shell = read("desktop/mac/shell.js"), shellCss = read("desktop/mac/shell.css");
const base = "http://127.0.0.1:5351/index.html";
export { openView };

let server;
const browsers = {};
before(async () => {
  server = spawn("python3", ["-m", "http.server", "5351", "--bind", "127.0.0.1"], { cwd: new URL("../../public", import.meta.url), stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base).then(r => r.ok, () => false)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("test server did not start");
});
after(async () => {
  await Promise.all(Object.values(browsers).map(browser => browser.close()));
  server.kill("SIGTERM");
});

export function both(name, run) {
  for (const mac of [false, true]) test(`${name} (${mac ? "Mac shell" : "web"})`, { skip: !hasPlaywright, timeout: 60000 }, async () => {
    const engine = mac ? "webkit" : "chromium", pw = await import(join(playwrightRoot, "index.mjs"));
    const browser = browsers[engine] ??= await pw[engine].launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await page.clock.install({ time: new Date("2026-12-27T10:00:00") });
      await page.addInitScript(() => {
        for (const key of ["life-ledger-demo-dismissed-v1", "life-ledger-ledger-onboarding-dismissed", "life-ledger-today-cards-onboarding-dismissed"]) localStorage.setItem(key, "1");
        localStorage.setItem("life-ledger-language", "en");
        // asking: the browser's question is open and speech.answer() says yes. ended: how each dictation was ended.
        // late: the browser still delivers the last words after stop(), with speech.last(). speech.deny(): refused as in
        // Safari, with an error and no end event.
        Object.assign(window, { asking: false, refuse: false, late: false, focused: true, ended: [] });
        document.hasFocus = () => window.focused;
        window.SpeechRecognition = window.webkitSpeechRecognition = class {
          start() { if (window.refuse) throw new Error("start refused"); window.speech = this; if (!window.asking) this.answer(); }
          answer() { queueMicrotask(() => this.onstart?.()); }
          say(text) { this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); }
          stop() { window.ended.push("stop"); if (!window.late) this.onend(); }
          last(text) { this.say(text); this.onend(); }
          abort() { window.ended.push("abort"); this.onend(); }
          deny() { this.onerror({ error: "not-allowed" }); }
        };
      });
      if (mac) await page.addInitScript(({ shell, shellCss }) => {
        window.__TAURI__ = { core: { invoke: async () => null }, event: { listen: async () => () => {} }, app: { getVersion: async () => "3.1.2" }, window: { getCurrentWindow: () => ({ show: async () => {}, isFullscreen: async () => false }) } };
        new Function(shell)();
        document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = shellCss; document.head.append(s); });
      }, { shell, shellCss });
      await page.goto(`${base}?mode=local`);
      await page.locator(".main-nav > .nav-item").first().waitFor({ state: "attached" });
      await run(page);
    } finally { await page.context().close(); }
  });
}

// Where to dictate: how to get there, and the button.
export const PLACES = {
  "the day note": { open: async () => {}, button: "#journalDictate" },
  "its larger window": { open: page => page.locator("#journalPopoutButton").click(), button: "#journalPopoutDictate" },
  "the weekly reflection": {
    open: async page => { await openView(page, "week"); const start = page.locator("#weekEmptyStartReview"); if (await start.isVisible()) await start.click(); },
    button: ".week-review-content .field-voice-button",
  },
};
export const ended = page => page.evaluate(() => window.ended.splice(0));
export const listening = (page, { button }) => page.locator(`${button}.is-listening`).count();
export const press = (page, { button }) => page.locator(button).click();
export const DAY = "2026-12-27", WEEK = "2026-W52"; // a Sunday
export const written = page => page.evaluate(() => ({ ...Object.fromEntries(Object.entries(LifeLedgerData.read().logs).filter(([, log]) => log.note).map(([day, log]) => [day, log.note])), ...LifeLedgerData.read().weeklyOutputs }));
// Something on top of the whole page, whichever place is dictated into: the app ends the dictation.
export const openSettings = async page => { await page.evaluate(() => document.querySelector("#settingsButton").click()); await page.clock.fastForward(1000); };
export const closeDialog = page => page.evaluate(() => [...document.querySelectorAll("dialog[open]")].at(-1).close());
// The window stays visible, another one has the focus.
export const leaveWindow = page => page.evaluate(() => { window.focused = false; window.dispatchEvent(new Event("blur")); });
export const comeBack = page => page.evaluate(() => { window.focused = true; window.dispatchEvent(new Event("focus")); });
export const setHidden = (page, hidden) => page.evaluate(hidden => { Object.defineProperty(document, "hidden", { value: hidden, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, hidden);
