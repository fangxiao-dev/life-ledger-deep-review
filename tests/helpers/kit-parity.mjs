// The kit in the real Android product (every app style sheet, real start, Android root) computes the same styles as
// in the preview, which has none of them. The component page is injected into a throwaway build in a temp folder:
// inside an old page container, or outside all of them, where the bottom bar and the panels will live.
// The sheet and the dialog portal to <body>; they follow only the page that is open.
// The cases are spread over several test files because one file may not take longer than a minute.
// LL_PARITY_SHOTS=<folder> also saves screenshots of both sides.
import { existingUser } from "./existing-user.mjs";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hasPlaywright, openView, playwrightRoot } from "../playwright-resolve.mjs";
import { serve } from "./static-server.mjs";
import { startPreview } from "../../scripts/android-preview.mjs";
import { prepare } from "../../scripts/android-prepare.mjs";
import { compare, walk } from "../preview/styleDiff.mjs";
import { text } from "../preview/text.js";

// Takes the place of the Android root in the throwaway build.
const FIXTURE = `
export { firstRun } from "./FirstRun.jsx";
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { I18nProvider } from "react-aria-components";
import { App } from "../app.jsx";
import { ComponentsPage } from "../../tests/preview/ComponentsPage.jsx";
import { text } from "../../tests/preview/text.js";
import "../../tests/preview/preview.css";
export function AndroidApp() {
  const [host, setHost] = useState(null);
  useEffect(() => {
    document.documentElement.dataset.styles = "app"; // switches the preview's own page rules off
    window.__showKit = id => setHost(document.getElementById(id));
  }, []);
  const t = text[localStorage.getItem("life-ledger-language")];
  // Fixed, so every container gives the page the full screen width, as the preview does.
  return <><App /><div id="parity-outside" />{host && createPortal(
    <div id="parity-host" style={{ position: "fixed", inset: 0, zIndex: 90, overflow: "auto", background: "var(--paper)" }}>
      <I18nProvider locale={t.locale}><ComponentsPage t={t} /></I18nProvider>
    </div>, host)}</>;
}
`;
const fixture = {
  name: "kit-parity",
  setup(b) {
    b.onLoad({ filter: /[\\/]ui[\\/]android[\\/]AndroidApp\.jsx$/ }, ({ path }) =>
      ({ contents: FIXTURE, loader: "jsx", resolveDir: join(path, "..") }));
  },
};
export const VARIANTS = {
  light: { name: "light-zh-412", lang: "zh", width: 412, theme: "light" },
  dark: { name: "dark-de-360", lang: "de", width: 360, theme: "dark" },
};
// [container id, the page that is open]
export const CONTAINERS = [["todayView", "today"], ["ledgerView", "ledger"], ["timelineView", "timeline"], ["habitsView", "habits"]];
export const OUTSIDE = CONTAINERS.map(([, view]) => ["parity-outside", view]);
const shots = process.env.LL_PARITY_SHOTS;

export function kitParity(variant, cases, where) {
  const { name, lang, width, theme } = variant;
  let dist, app, preview, browser;
  before(async () => {
    if (!hasPlaywright) return;
    dist = await mkdtemp(join(tmpdir(), "ll-android-parity-"));
    await prepare(dist, { uiPlugins: [fixture] });
    app = await serve(dist);
    preview = await startPreview({ port: 0, cache: true });
    const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
    // "chromium" channel: the full browser, so no separate headless shell is needed.
    browser = await chromium.launch({ headless: true, channel: "chromium" });
    if (shots) await mkdir(shots, { recursive: true });
  });
  after(async () => {
    await browser?.close();
    app?.close();
    preview?.server.close();
    if (dist) await rm(dist, { recursive: true, force: true });
  });

  async function open() {
    const context = await browser.newContext({ viewport: { width, height: 915 }, hasTouch: true, isMobile: true });
    // The shared style sheet asks Google Fonts; the app cannot reach it either.
    await context.route(url => url.hostname !== "127.0.0.1", route => route.fulfill({ contentType: "text/css", body: "" }));
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    return { context, page, errors };
  }

  // The page as it is, then the panel and the dialog, whose edges have to stay visible without a shadow.
  async function shoot(page, label) {
    if (!shots) return;
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement?.blur());
    for (const [trigger, role] of [[text[lang].openSheet, "dialog"], [text[lang].openConfirm, "alertdialog"]]) {
      await page.getByRole("button", { name: trigger }).click();
      await page.getByRole(role).waitFor();
      await page.screenshot({ path: join(shots, `${label}-${role}.png`), animations: "disabled" });
      await page.keyboard.press("Escape");
      await page.getByRole(role).waitFor({ state: "detached" });
    }
    await page.setViewportSize({ width, height: 1900 });
    await page.screenshot({ path: join(shots, `${label}.png`), animations: "disabled" });
  }

  async function inPreview() {
    const { context, page, errors } = await open();
    await page.goto(`${preview.url}?lang=${lang}&theme=${theme}`);
    await page.locator("[data-kit=tabbar]").waitFor();
    const rows = new Map(await walk(page, text[lang]));
    await shoot(page, `${name}-preview`);
    await context.close();
    assert.deepEqual(errors, []);
    return rows;
  }

  async function inApp([host, view]) {
    const { context, page, errors } = await open();
    await context.addInitScript(values => {
      localStorage.setItem("life-ledger-language", values.lang);
      localStorage.setItem("life-ledger-theme", values.theme);
    }, { lang, theme });
    await existingUser(context);
    await page.goto(app.url);
    await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && window.__showKit);
    // The first-run hint lies over everything on Today and would take the pointer.
    await page.evaluate(() => document.querySelector("[data-tc-onboard-dismiss]")?.click());
    if (view !== "today") await openView(page, view);
    await page.evaluate(id => window.__showKit(id), host);
    await page.locator("#parity-host [data-kit=tabbar]").waitFor();
    assert.deepEqual(await page.evaluate(() => [document.body.dataset.activeView, document.documentElement.dataset.theme,
      document.querySelector("#parity-host").parentElement.id]), [view, theme, host]);
    const rows = new Map(await walk(page, text[lang]));
    await shoot(page, `${name}-${host}-${view}`);
    await context.close();
    assert.deepEqual(errors, []);
    return rows;
  }

  test(`the kit keeps its look in the Android product, ${where} (${name})`, { skip: !hasPlaywright }, async () => {
    const [reference, ...found] = await Promise.all([inPreview(), ...cases.map(inApp)]);
    assert.ok(reference.size > 500, `compared ${reference.size}`);
    const report = cases.flatMap(([host, view], i) => {
      const { extra, diffs } = compare(reference, found[i]);
      return [...(extra ? [`${host}, ${view} open: ${extra} extra elements`] : []), ...diffs.map(diff => `${host}, ${view} open: ${diff}`)];
    });
    assert.equal(report.length, 0, `${report.length} differences\n${report.slice(0, 60).join("\n")}`);
  });
}
