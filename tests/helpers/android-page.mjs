// Opens android-dist in a headless phone page, records console errors and requests to other hosts.
import { after } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { playwrightRoot } from "../playwright-resolve.mjs";
import { serve } from "./static-server.mjs";
import { androidDist } from "./android-dist.mjs";
import { existingUser } from "./existing-user.mjs";

export const TABS = ["today", "ledger", "timeline", "habits"];

// One browser per test file, a fresh context per page: closing Chromium can take tens of seconds on Windows.
let launched;
after(async () => { await (await launched)?.close(); });
const launch = async () => {
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  // "chromium" channel: the full browser, so no separate headless shell is needed.
  return chromium.launch({ headless: true, channel: "chromium" });
};

export async function onAndroid(run, { width = 412, height = 915, lang = "zh", theme = "light", dist = androidDist, init } = {}) {
  const server = await serve(dist);
  const context = await (await (launched ||= launch())).newContext({ viewport: { width, height }, hasTouch: true });
  try {
    const external = [];
    // The app makes no request to another host; any that happens is recorded and stubbed.
    await context.route(url => url.hostname !== "127.0.0.1", route => {
      external.push(new URL(route.request().url()).hostname);
      return route.fulfill({ contentType: "text/css", body: "" });
    });
    await context.addInitScript(([l, t]) => {
      localStorage.setItem("life-ledger-language", l);
      localStorage.setItem("life-ledger-language-preference-set", "true");
      localStorage.setItem("life-ledger-theme", t);
      // The one-time Today hint floats over the cards being tapped.
      localStorage.setItem("life-ledger-today-cards-onboarding-dismissed", "1");
    }, [lang, theme]);
    if (init) await context.addInitScript(init);
    await existingUser(context);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(server.url, { waitUntil: "load" });
    await ready(page);
    await run(page, { errors, external, url: server.url });
  } finally {
    await context.close();
    server.close();
  }
}

// Init script: the page takes itself for the Android app, with Tauri's Back event faked the way AppPlugin raises it.
// pressBack() answers "handled" while the page listens and "exit" when the system default would leave the app.
export const nativeBridge = () => {
  const listeners = new Map();
  let next = 0;
  class Channel {
    constructor(onmessage) { this.id = Date.now() * 100 + ++next; this.onmessage = onmessage; }
  }
  window.__TAURI__ = { core: { Channel, invoke: async (command, args) => {
    if (command === "plugin:app|register_listener") listeners.set(args.handler.id, args.handler);
    if (command === "plugin:app|remove_listener") listeners.delete(args.channelId);
    return null;
  } } };
  window.LifeLedgerAndroidBackup = { pickImport() {}, pickExport() {} };
  window.backListeners = () => listeners.size;
  window.pressBack = () => {
    if (!listeners.size) return "exit";
    for (const channel of listeners.values()) channel.onmessage({ canGoBack: false });
    return "handled";
  };
};

export const ready = page => page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && document.querySelector("#todayHabits .habit-card"));

// "+" opens the mood section; the money form is one tap further. Nothing to press when the panel came back to it.
export async function toMoney(page) {
  const tab = page.locator('.ll-money-sheet [role=tab][data-key="money"]');
  if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
  await page.locator(".ll-money").waitFor();
}

export async function openTab(page, view) {
  await page.locator(".ll-android-nav .kit-tab").nth(TABS.indexOf(view)).click();
  await page.waitForFunction(v => document.body.dataset.activeView === v, view);
}

export const selectedTab = page => page.evaluate(() =>
  [...document.querySelectorAll(".ll-android-nav .kit-tab")].findIndex(tab => tab.getAttribute("aria-current") === "page"));

export const pastDate = page => page.evaluate(() => {
  const d = new Date(Date.now() - 3 * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
});
