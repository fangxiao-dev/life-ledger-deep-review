// Preview screenshots with countable assertions: node tests/preview/shots.mjs [outdir]
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { startPreview } from "../../scripts/android-preview.mjs";
import { playwrightRoot } from "../playwright-resolve.mjs";
import { text } from "./text.js";

const out = process.argv[2] || "output/qa/tkt01-batch1";
const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
const { server, url } = await startPreview({ port: 0 });
// The "chromium" channel runs headless in the full build; the separate headless shell may not be installed.
const browser = await chromium.launch({ headless: true, channel: "chromium" });
await mkdir(out, { recursive: true });

async function open(lang, width, height, theme = "light") {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  const problems = [];
  page.on("console", message => { if (["error", "warning"].includes(message.type())) problems.push(message.text()); });
  page.on("pageerror", error => problems.push(error.message));
  page.on("request", request => { if (!request.url().startsWith(url) && !request.url().startsWith("data:")) problems.push(`external ${request.url()}`); });
  await page.goto(`${url}?lang=${lang}&theme=${theme}`);
  await page.locator("[data-kit=tabbar]").waitFor();
  return { page, problems };
}

async function checkLayout(page) {
  const found = await page.evaluate(() => {
    const visible = node => node.getBoundingClientRect().width > 0;
    const buttons = [...document.querySelectorAll("button")].filter(visible);
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      outside: [...document.querySelectorAll("[data-kit]")].filter(node => visible(node)
        && (node.getBoundingClientRect().right > innerWidth + 0.5 || node.scrollWidth > node.clientWidth + 1)).map(node => node.className),
      small: buttons.filter(node => { if (node.style.width === "1px") return false; // React Aria's screen-reader dismiss button
         const box = node.getBoundingClientRect(); return box.width < 48 || box.height < 48; }).map(node => node.className),
      unnamed: buttons.filter(node => !(node.getAttribute("aria-label") || node.textContent.trim())).length,
      wrapped: [...document.querySelectorAll(".kit-tab-label")].filter(node => node.getClientRects().length !== 1
        || node.getBoundingClientRect().height > 1.8 * parseFloat(getComputedStyle(node).fontSize)).length,
    };
  });
  assert.deepEqual(found, { overflow: 0, outside: [], small: [], unnamed: 0, wrapped: 0 });
}

async function shot(name, lang, width, height, act, counts, fullPage = false, theme) {
  const { page, problems } = await open(lang, width, height, theme);
  await act?.(page);
  await checkLayout(page);
  assert.equal(await page.evaluate(async () => localStorage.length + sessionStorage.length + (await indexedDB.databases()).length), 0, `${name}: no storage`);
  const result = {};
  for (const [selector, expected] of Object.entries(counts)) {
    result[selector] = await page.locator(selector).count();
    assert.equal(result[selector], expected, `${name}: ${selector}`);
  }
  await page.screenshot({ path: join(out, `${name}.png`), fullPage, animations: "disabled" });
  assert.deepEqual(problems, [], name);
  console.log(`ok ${name}.png`, JSON.stringify(result), "overflow=0");
  await page.close();
}

const openSheet = lang => async page => {
  const trigger = page.getByRole("button", { name: text[lang].openSheet });
  await trigger.click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await trigger.evaluate(node => node === document.activeElement), true, "focus returns to the trigger");
  await trigger.click();
  await page.getByRole("dialog").waitFor();
};
const openConfirm = lang => async page => {
  const trigger = page.getByRole("button", { name: text[lang].openConfirm });
  const dialog = page.getByRole("alertdialog");
  const presses = page.locator(".preview-page header p");
  const cancelled = async dismiss => {
    await trigger.click();
    assert.equal(await page.locator("[data-kit=cancel]").evaluate(node => node === document.activeElement), true, "cancel is focused");
    await dismiss();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await presses.textContent(), `${text[lang].presses} 0`, "nothing confirmed");
  };
  await cancelled(() => page.keyboard.press("Escape"));
  await cancelled(() => page.mouse.click(5, 5));
  await trigger.click();
  await dialog.waitFor();
};

try {
  for (const [lang, width] of [["zh", 412], ["de", 360]]) {
    const at = `${lang}-${width}`;
    await shot(`components-${at}`, lang, width, 915, null, { "[data-kit=key]": 16, "[data-kit=tab]": 4, "[data-kit=add]": 2, "[aria-current=page]": 1 }, true);
    await shot(`sheet-${at}`, lang, width, 915, openSheet(lang), { "[data-kit=sheet]": 1, "[data-kit=sheet] [data-kit=key]": 16 });
    await shot(`confirm-${at}`, lang, width, 915, openConfirm(lang), { "[data-kit=confirm]": 1, "[data-kit=confirm] button[data-kit]": 2 });
  }
  await shot("components-zh-412-dark", "zh", 412, 915, null, { "[data-kit=add]": 2 }, true, "dark");
  await shot("sheet-zh-412-dark", "zh", 412, 915, openSheet("zh"), { "[data-kit=sheet]": 1 }, false, "dark");
  await shot("confirm-zh-412-dark", "zh", 412, 915, openConfirm("zh"), { "[data-kit=confirm]": 1 }, false, "dark");
} finally {
  await browser.close();
  server.close();
}
