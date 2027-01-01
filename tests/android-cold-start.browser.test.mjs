// A cold start never shows the markup's Chinese text or its "0/3" before the first render, and never stays blank.
import test from "node:test";
import assert from "node:assert/strict";
import { onFirstRun, skip, appReady } from "./helpers/first-run-page.mjs";
import { STARTER_HABITS } from "../core/config.js";

const record = JSON.stringify({ habits: STARTER_HABITS.slice(0, 1), meta: { updatedAt: 0, starterPackVersion: 2 } });
const CHINESE = /[\u3400-\u9fff]/, PLACEHOLDER_COUNT = /\/\s*3(?!\d)/;

// What the Today page shows, every frame from the first one.
const watch = () => {
  window.frames_ = [];
  const look = () => {
    const page = document.querySelector("#todayView");
    if (page) {
      const text = page.innerText;
      if (window.frames_.at(-1) !== text) window.frames_.push(text);
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
const shown = page => page.evaluate(() => {
  const main = document.querySelector("main.main-content");
  return Boolean(main) && getComputedStyle(main).visibility === "visible";
});
const todayText = page => page.locator("#todayView").innerText();
const rightLanguage = (text, words, when) => {
  assert.match(text, words, when);
  assert.doesNotMatch(text, CHINESE, when);
  assert.doesNotMatch(text, PLACEHOLDER_COUNT, when);
};
const START = { en: ["en-US", /Completed today/i], de: ["de-DE", /Heute erledigt|Heute geschafft|Erledigt/i] };
// onFirstRun has already opened the page: start again with the scripts held back the way the test wants.
const again = async (page, context, url, pattern, handle) => {
  await appReady(page);
  await context.route(pattern, handle);
  await page.goto(url, { waitUntil: "commit" });
};

for (const [lang, [locale, words]] of Object.entries(START)) {
  test(`${lang}: a slow cold start shows nothing of the placeholders`, { skip }, () => onFirstRun(async (page, { context, url }) => {
    await again(page, context, url, /\.js(\?|$)/, async route => {
      await new Promise(done => setTimeout(done, 250));
      await route.continue();
    });
    await appReady(page);
    await page.locator("#progressNumber[data-value]").waitFor();
    await page.waitForTimeout(500);
    const frames = await page.evaluate(() => window.frames_);
    for (const text of frames) {
      assert.doesNotMatch(text, CHINESE);
      assert.doesNotMatch(text, PLACEHOLDER_COUNT);
    }
    assert.ok(frames.length > 1, "watched from before the page had anything to show");
    rightLanguage(frames.at(-1), words, "the last frame");
    assert.match(frames.at(-1), /0\s*\/\s*1/);
  }, { locale, record, init: watch }));
}

test("a script that fails to load leaves the notice and the page in the right language, not blank", { skip }, () => onFirstRun(async (page, { context, url }) => {
  await again(page, context, url, "**/vendor/widget-ui.js*", route => route.abort());
  await page.getByRole("alert").filter({ hasText: "could not finish loading" }).waitFor();
  assert.equal(await shown(page), true);
  rightLanguage(await todayText(page), START.en[1], "after the failure");
}, { locale: "en-US", record, expectErrors: true }));

test("a script that fails before the language is known still leaves the page shown", { skip }, () => onFirstRun(async (page, { context, url }) => {
  await again(page, context, url, "**/core.js*", route => route.abort());
  await page.getByRole("alert").filter({ hasText: "could not finish loading" }).waitFor();
  assert.equal(await shown(page), true);
}, { locale: "en-US", record, expectErrors: true }));

test("with no render at all the page is shown after 10 s, in the language that is known", { skip }, () => onFirstRun(async (page, { context, url }) => {
  await again(page, context, url, "**/vendor/widget-ui.js*", () => {}); // never answered
  await page.waitForTimeout(6000);
  assert.equal(await shown(page), false, "still waiting for the first render");
  await page.waitForTimeout(6000);
  assert.equal(await shown(page), true);
  rightLanguage(await todayText(page), START.de[1], "after 10 s");
}, { locale: "de-DE", record }));

// The wait ends once. A render on the timer after that would close what the user opened (a long Journal entry).
const count = () => {
  window.renders = 0;
  window.addEventListener("life-ledger-rendered", () => { window.renders += 1; });
};
const renders = page => page.evaluate(() => window.renders);

test("after a normal start the 10 s render nothing again", { skip }, () => onFirstRun(async page => {
  await appReady(page);
  await page.waitForTimeout(1000);
  const before = await renders(page);
  assert.ok(before > 0);
  await page.waitForTimeout(11_000);
  assert.equal(await renders(page), before);
}, { locale: "en-US", record, init: count }));

test("after a script failed the page is rendered once, not again at 10 s", { skip }, () => onFirstRun(async (page, { context, url }) => {
  await again(page, context, url, "**/vendor/widget-ui.js*", route => route.abort());
  await page.getByRole("alert").filter({ hasText: "could not finish loading" }).waitFor();
  await page.waitForTimeout(11_000);
  assert.equal(await renders(page), 1);
}, { locale: "en-US", record, expectErrors: true, init: count }));

test("the sample route shows its page", { skip }, () => onFirstRun(async (page, { url }) => {
  await appReady(page);
  await page.goto(`${url}/?local-preview=demo-showcase-v1`);
  await appReady(page);
  await page.waitForFunction(() => getComputedStyle(document.querySelector("main.main-content")).visibility === "visible", null, { timeout: 5000 });
}, { locale: "en-US", record }));
