// Shared by the tests/android-kit-*.browser.test.mjs files: one preview server and one browser per file.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before } from "node:test";
import { hasPlaywright, playwrightRoot } from "../playwright-resolve.mjs";
import { startPreview } from "../../scripts/android-preview.mjs";
import { text } from "./text.js";
import { fontsLoaded } from "../helpers/fonts.mjs";

export const root = new URL("../../", import.meta.url);
export const skip = !hasPlaywright;
// Live bindings: set before the first test of the importing file runs.
export let server, url, browser;

before(async () => {
  if (skip) return;
  ({ server, url } = await startPreview({ port: 0, cache: true }));
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  // The "chromium" channel runs headless in the full build; the separate headless shell may not be installed.
  browser = await chromium.launch({ headless: true, channel: "chromium" });
});
after(async () => {
  await browser?.close();
  server?.close();
});

// Opens the preview; every element.animate() call and page error is recorded.
export async function open({ lang = "zh", width = 412, screen = "components", init, ...options } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 915 }, ...options });
  const problems = [];
  const external = [];
  page.on("console", message => { if (["error", "warning"].includes(message.type())) problems.push(message.text()); });
  page.on("pageerror", error => problems.push(error.message));
  page.on("request", request => { if (!request.url().startsWith(url) && !request.url().startsWith("data:")) external.push(request.url()); });
  await page.addInitScript(() => {
    window.__animations = [];
    const original = Element.prototype.animate;
    Element.prototype.animate = function (frames, timing) {
      window.__animations.push({ target: String(this.getAttribute("class")), frames, ...timing });
      return original.call(this, frames, timing);
    };
  });
  if (init) await page.addInitScript(init);
  await page.goto(`${url}?lang=${lang}&screen=${screen}`);
  await page.locator("#root > *").first().waitFor();
  await fontsLoaded(page);
  return { page, problems, external };
}

// The library hands the focus on a frame or two after a layer has come or gone: waits for it, false when it never arrives.
export const hasFocus = item => item.evaluate(async node => {
  for (const end = performance.now() + 5000; node !== document.activeElement && performance.now() < end;) await new Promise(requestAnimationFrame);
  return node === document.activeElement;
});

// Not the ones that never end.
export const settle = page => page.evaluate(() => Promise.all(document.getAnimations()
  .filter(animation => animation.effect.getComputedTiming().endTime !== Infinity).map(animation => animation.finished.catch(() => {}))));
export const sheetOf = page => page.locator("[data-kit=sheet]");

export async function openSheet(page, t = text.zh) {
  await page.getByRole("button", { name: t.openSheet }).click();
  await sheetOf(page).waitFor();
  await settle(page);
}

export async function drag(page, share) {
  const handle = await page.locator(".kit-handle").boundingBox();
  const { height } = await sheetOf(page).boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + height * share, { steps: 8 });
  const moved = await sheetOf(page).evaluate(node => new DOMMatrix(getComputedStyle(node).transform).m42);
  await page.mouse.up();
  return { moved, height };
}

