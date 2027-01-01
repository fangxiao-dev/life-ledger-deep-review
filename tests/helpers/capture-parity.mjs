// Shared by the android-capture-parity and -parity-after browser tests: the old entry sheet (Web build) beside the panel
// (android-dist), and the steps that type the same input into each.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import "../../core/ledger-core.js";
import { hasPlaywright, playwrightRoot, openView } from "../playwright-resolve.mjs";
import { serve } from "./static-server.mjs";
import { androidDist, assertAndroidDistFresh } from "./android-dist.mjs";
import { nativeBridge, toMoney } from "./android-page.mjs";
import { existingUser } from "./existing-user.mjs";
import { deleteDraft } from "./android-drafts.mjs";

export const skip = !hasPlaywright;
export const L = globalThis.LifeLedgerLedger;
export const TODAY = "2026-11-25";
const servers = [];
// Live bindings: set before the first test of the importing file runs.
export let web, android;
export const errors = [];
let browser;
// Not the helper's ready(): it waits for habit cards, and the fixed clock is before the day the fixture's habits start.
export const ready = page => page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && document.querySelector(".ll-android-nav .kit-add"));

async function openPage(dist, { init = [], viewport }) {
  const server = await serve(dist);
  servers.push(server);
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route(url => url.hostname !== "127.0.0.1", route => route.abort());
  await context.addInitScript(() => {
    localStorage.setItem("life-ledger-language", "zh");
    localStorage.setItem("life-ledger-language-preference-set", "true");
    localStorage.setItem("life-ledger-ledger-onboarding-dismissed", "1");
    localStorage.setItem("life-ledger-today-cards-onboarding-dismissed", "1");
    localStorage.setItem("life-ledger-demo-dismissed-v1", "1");
  });
  for (const script of init) await script(context);
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
  return { page, url: server.url };
}

before(async () => {
  if (skip) return;
  await assertAndroidDistFresh();
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  browser = await chromium.launch({ headless: true, channel: "chromium" });
  web = await openPage(fileURLToPath(new URL("../../public/", import.meta.url)), { viewport: { width: 1280, height: 900 } });
  await web.page.goto(`${web.url}/index.html?mode=local`, { waitUntil: "networkidle" });
  await openView(web.page, "ledger");
  await web.page.locator("[data-money-add]").waitFor();
  android = await openPage(androidDist, { viewport: { width: 412, height: 915 }, init: [context => context.addInitScript(nativeBridge), existingUser] });
  await android.page.goto(android.url);
  await ready(android.page);
});
after(() => {
  void browser?.close();
  servers.forEach(server => server.close());
});

export function fixture({ accounts = 1, rates = {} } = {}) {
  const ledger = L.normalize(null, { lang: "zh" });
  if (accounts === 0) ledger.accounts.forEach(account => { account.archived = true; });
  if (accounts === 2) ledger.accounts.push({ ...ledger.accounts[0], id: "second", name: "Second" });
  Object.assign(ledger.meta.fxCache, rates);
  return ledger;
}
export const category = (ledger, slug) => ledger.categories.find(item => item.defaultSlug === slug);
export const categoryName = (ledger, slug) => L.localizedCategoryName(category(ledger, slug), "zh");
export const give = (page, ledger) => page.evaluate(next => window.LifeLedgerData.update(data => { data.ledger = next; }), ledger);
export const read = page => page.evaluate(() => structuredClone(window.LifeLedgerData.read().ledger));

// Types into the old sheet what `input` says, in the order a person would: note, category, the rest.
export async function oldSheet(ledger, input) {
  const { page } = web;
  const sheet = page.locator("#moneySheetRoot");
  const gone = () => page.locator("#moneySheetRoot.money-open").waitFor({ state: "detached" });
  // A case that failed half way must not take the next ones with it.
  if (await page.locator("#moneySheetRoot.money-open").count()) { await sheet.locator("button[data-close-sheet]").click(); await gone(); }
  await give(page, ledger);
  await page.locator("[data-money-add]").click();
  // Open means the amount has the focus: the sheet takes it a frame after it is drawn. Until then it is drawn but not
  // yet seen, which Playwright fills all the same, and the late focus would send the next text into the amount.
  // (Reproduced by delaying that frame; a slowed page alone did not show it.)
  await page.waitForFunction(() => document.activeElement === document.querySelector("#moneySheetRoot input[name=amount]"));
  if (input.paste === undefined) await sheet.locator("input[name=amount]").fill(input.amount);
  else {
    await page.evaluate(text => navigator.clipboard.writeText(text), input.paste);
    await sheet.locator("input[name=amount]").focus();
    await page.keyboard.press("ControlOrMeta+V");
  }
  if (input.note) await sheet.locator("input[name=note]").fill(input.note);
  if (input.pick) {
    await sheet.locator("[data-picker-btn]").click();
    await page.locator("#moneyPickerPanel .money-picker-item").filter({ hasText: new RegExp(`^${categoryName(ledger, input.pick)}$`) }).click();
  }
  if (input.remember) await sheet.locator("[data-learn] input").check();
  if (input.account) await sheet.locator("select[name=account]").selectOption(input.account);
  if (input.currency) await sheet.locator("select[name=currency]").selectOption(input.currency);
  if (input.rate && input.rateFirst) await sheet.locator("input[name=rate]").fill(input.rate);
  if (input.date) await sheet.locator("input[name=date]").fill(input.date);
  if (input.rate && !input.rateFirst) await sheet.locator("input[name=rate]").fill(input.rate);
  if (input.currency) await page.waitForFunction(() => !document.querySelector("[data-fx-text]").textContent.includes("正在"));
  await sheet.locator("button[type=submit]").click();
  await page.waitForTimeout(50);
  // Read in one go: a sheet that saved is being removed.
  const error = await page.evaluate(() => document.querySelector("#moneySheetRoot [data-error]")?.textContent || "");
  const saved = await read(page);
  if (error) await sheet.locator("button[data-close-sheet]").click();
  await gone();
  return { saved, error };
}

// The same through the panel of the Android product. Returns what the ledger holds and the panel's error, if any.
export async function panel(ledger, input, { keep = false } = {}) {
  const { page } = android;
  // A case that failed half way must not take the next ones with it.
  while (await page.locator("[data-kit=sheet]").count()) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
  if (!keep) await give(page, ledger);
  await deleteDraft(page);
  await page.locator(".ll-android-nav .kit-add").click();
  const sheet = page.locator(".ll-money-sheet");
  await sheet.waitFor();
  await toMoney(page);
  const picker = page.locator(".ll-picker-sheet");
  const shut = async () => { await page.keyboard.press("Escape"); await picker.waitFor({ state: "detached" }); };
  await page.keyboard.type(input.amount);
  if (input.note) await sheet.locator(".ll-money-note input").fill(input.note);
  if (input.pick) {
    if (category(ledger, input.pick).kind === "income") await sheet.getByRole("tab", { name: "收入" }).click();
    await sheet.locator(".ll-money-category").click();
    // By its title: the row already chosen also carries a tick in its name.
    await picker.locator(".kit-row-title").filter({ hasText: new RegExp(`^${categoryName(ledger, input.pick)}$`) }).first().click();
    await picker.waitFor({ state: "detached" });
  }
  if (input.currency) {
    await sheet.getByRole("button", { name: /^币种 / }).click();
    await picker.locator(".kit-row").filter({ hasText: input.currency }).click();
    await picker.waitFor({ state: "detached" });
  }
  const typeRate = async () => {
    await sheet.getByRole("button", { name: /更多/ }).click();
    await picker.locator(".ll-money-rate input").fill(input.rate);
    await shut();
  };
  if (input.rate && input.rateFirst) await typeRate();
  if (input.date) {
    await sheet.getByRole("button", { name: /^日期 / }).click();
    const day = picker.locator(`[data-date="${input.date}"]`);
    if (input.date > TODAY) {
      assert.ok(await day.isDisabled(), "a future day cannot be picked");
      await shut();
    } else {
      for (let back = 0; back < 3 && !(await day.count()); back += 1) await picker.getByRole("button", { name: "上个月" }).click();
      await day.click();
      await picker.waitFor({ state: "detached" });
    }
  }
  if (input.rate && !input.rateFirst) await typeRate();
  if (input.remember || input.account) {
    await sheet.getByRole("button", { name: /更多/ }).click();
    if (input.account) await picker.locator(".kit-row").filter({ hasText: "Second" }).click();
    if (input.remember) await picker.locator(".ll-money-learn input").check();
    await shut();
  }
  if (input.currencyAgain) {
    await sheet.getByRole("button", { name: /^币种 / }).click();
    await picker.locator(".kit-row").filter({ hasText: input.currency }).click();
    await picker.waitFor({ state: "detached" });
  }
  await sheet.locator(".kit-key-confirm").click();
  const shown = sheet.locator(".ll-money-error");
  await Promise.race([sheet.waitFor({ state: "detached" }), shown.waitFor()]);
  const error = (await shown.count()) ? await shown.textContent() : "";
  if (error) {
    // The save key was off while saving and lost the focus; the sheet takes it back within a few frames.
    await page.waitForFunction(() => document.querySelector(".ll-money-sheet").contains(document.activeElement));
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
  }
  await page.waitForTimeout(200); // the follow-up runs after the panel has closed
  return { saved: await read(page), error };
}

// Everything but ids and clock times. An account added on the fly has a random id: compared by its name.
export function comparable(ledger) {
  const accountName = id => ledger.accounts.find(account => account.id === id)?.name;
  return {
    entries: ledger.transactions.map(({ id, createdAt, updatedAt, accountId, ...rest }) => ({ ...rest, account: accountName(accountId) })),
    hints: ledger.meta.noteCategoryHints,
    recent: ledger.meta.recentCategoryIds,
    accounts: ledger.accounts.map(account => [account.name, account.archived]),
  };
}
