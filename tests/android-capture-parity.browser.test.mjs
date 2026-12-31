// R31, first half: the same input through the old entry sheet (Web build, no network) and through the Android
// buildEntry gives the same entry and the same learned rules. The second half, through the new panel, comes when
// that panel is wired.
import assert from "node:assert/strict";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import "../core/ledger-core.js";
import { hasPlaywright, playwrightRoot, openView } from "./playwright-resolve.mjs";
import { serve } from "./helpers/static-server.mjs";
import { blankValue } from "../ui/android/capture/money-draft.js";
import { pasteAmount } from "../core/money-expression.js";
import { buildEntry, withGuess } from "../ui/android/capture/money-submit.js";

const skip = !hasPlaywright;
const L = globalThis.LifeLedgerLedger;
const TODAY = "2026-11-25";
let server, browser, page, errors;

before(async () => {
  if (skip) return;
  server = await serve(fileURLToPath(new URL("../public/", import.meta.url)));
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  browser = await chromium.launch({ headless: true, channel: "chromium" });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
  errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
  await page.addInitScript(() => {
    localStorage.setItem("life-ledger-language", "zh");
    localStorage.setItem("life-ledger-ledger-onboarding-dismissed", "1");
    localStorage.setItem("life-ledger-demo-dismissed-v1", "1");
  });
  await page.goto(`${server.url}/index.html?mode=local`, { waitUntil: "networkidle" });
  await openView(page, "ledger");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.locator("[data-money-add]").waitFor();
});
after(async () => {
  await browser?.close();
  server?.close();
});

function fixture({ accounts = 1, rates = {} } = {}) {
  const ledger = L.normalize(null, { lang: "zh" });
  if (accounts === 0) ledger.accounts.forEach(account => { account.archived = true; });
  if (accounts === 2) ledger.accounts.push({ ...ledger.accounts[0], id: "second", name: "Second" });
  Object.assign(ledger.meta.fxCache, rates);
  return ledger;
}
const category = (ledger, slug) => ledger.categories.find(item => item.defaultSlug === slug);

// Types into the old sheet what `input` says, in the order a person would: note, category, the rest.
async function oldSheet(ledger, input) {
  await page.evaluate(next => window.LifeLedgerData.update(data => { data.ledger = next; }), ledger);
  await page.locator("[data-money-add]").click();
  const sheet = page.locator("#moneySheetRoot");
  await sheet.locator("input[name=amount]").waitFor();
  if (input.paste === undefined) await sheet.locator("input[name=amount]").fill(input.amount);
  else {
    await page.evaluate(text => navigator.clipboard.writeText(text), input.paste);
    await sheet.locator("input[name=amount]").focus();
    await page.keyboard.press("ControlOrMeta+V");
  }
  if (input.note) await sheet.locator("input[name=note]").fill(input.note);
  if (input.pick) {
    await sheet.locator("[data-picker-btn]").click();
    await page.locator("#moneyPickerPanel .money-picker-item").filter({ hasText: new RegExp(`^${L.localizedCategoryName(category(ledger, input.pick), "zh")}$`) }).click();
  }
  if (input.remember) await sheet.locator("[data-learn] input").check();
  if (input.account) await sheet.locator("select[name=account]").selectOption(input.account);
  if (input.currency) await sheet.locator("select[name=currency]").selectOption(input.currency);
  if (input.date) await sheet.locator("input[name=date]").fill(input.date);
  if (input.rate) await sheet.locator("input[name=rate]").fill(input.rate);
  if (input.currency) await page.waitForFunction(() => !document.querySelector("[data-fx-text]").textContent.includes("正在"));
  await sheet.locator("button[type=submit]").click();
  await page.waitForTimeout(50);
  const error = (await sheet.locator("[data-error]").count()) ? await sheet.locator("[data-error]").textContent() : "";
  const saved = await page.evaluate(() => structuredClone(window.LifeLedgerData.read().ledger));
  if (error) await sheet.locator("button[data-close-sheet]").click();
  await page.locator("#moneySheetRoot.money-open").waitFor({ state: "detached" });
  return { saved, error };
}

// The same input as the Android form holds it.
function newForm(ledger, input) {
  let value = { ...blankValue(ledger, TODAY), expression: input.amount.replace(",", ".") };
  if (input.note) value = withGuess({ ...value, note: input.note }, ledger);
  if (input.pick) {
    const picked = category(ledger, input.pick);
    Object.assign(value, { kind: picked.kind, kindTouched: picked.kind === "income", categoryId: picked.id, catTouched: true });
  }
  return { ...value, learn: Boolean(input.remember), accountId: input.account || value.accountId, currency: input.currency || value.currency,
    date: input.date || value.date, rate: input.rate || "" };
}

// Everything but ids and clock times. An account added on the fly has a random id: compared by its name.
function comparable(ledger) {
  const accountName = id => ledger.accounts.find(account => account.id === id)?.name;
  return {
    entries: ledger.transactions.map(({ id, createdAt, updatedAt, accountId, ...rest }) => ({ ...rest, account: accountName(accountId) })),
    hints: ledger.meta.noteCategoryHints,
    recent: ledger.meta.recentCategoryIds,
    accounts: ledger.accounts.map(account => [account.name, account.archived]),
  };
}

const learned = () => {
  const ledger = fixture();
  ledger.meta.noteCategoryHints.nebenjob = category(ledger, "side-income").id;
  return ledger;
};
const CASES = [
  ["guessed category", () => fixture(), { amount: "12,50", note: "Rewe Markt" }],
  ["picked and remembered", () => fixture(), { amount: "8", note: "Bude am Eck", pick: "dining", remember: true }],
  ["picked, not remembered", () => fixture(), { amount: "8", note: "Bude am Eck", pick: "dining" }],
  ["fallback category", () => fixture(), { amount: "3.20", note: "qqq" }],
  ["fallback, no note", () => fixture(), { amount: "3.20" }],
  ["income picked", () => fixture(), { amount: "1000", note: "Gehalt Firma", pick: "salary", remember: true }],
  ["income by a learned rule", learned, { amount: "50", note: "Nebenjob" }],
  ["second account", () => fixture({ accounts: 2 }), { amount: "5", note: "Rewe", account: "second" }],
  ["no account left", () => fixture({ accounts: 0 }), { amount: "5", note: "Rewe" }],
  ["another currency, typed rate", () => fixture(), { amount: "10", note: "Rewe", currency: "USD", rate: "0,9" }],
  ["another currency, rate of the day", () => fixture({ rates: { "USD:2026-11-25": 0.91 } }), { amount: "10", note: "Rewe", currency: "USD" }],
  ["another currency, older rate", () => fixture({ rates: { "USD:2026-11-20": 0.93 } }), { amount: "10", note: "Rewe", currency: "USD" }],
  ["another currency on a weekend", () => fixture({ rates: { "USD:2026-11-20": 0.93 } }), { amount: "10", note: "Rewe", currency: "USD", date: "2026-11-22" }],
  ["past date", () => fixture(), { amount: "7", note: "Rewe", date: "2026-10-31" }],
];

for (const [name, make, input] of CASES) {
  test(`same entry as the old sheet: ${name}`, { skip }, async () => {
    const ledger = make();
    const old = await oldSheet(ledger, input);
    assert.equal(old.error, "");
    const built = buildEntry(ledger, newForm(ledger, input), { today: TODAY, lang: "zh" });
    assert.equal(built.ok, true, built.error);
    assert.equal(old.saved.transactions.length, 1);
    assert.deepEqual(comparable(built.ledger), comparable(old.saved));
    assert.deepEqual(errors, []);
  });
}

for (const [name, input, reason] of [
  ["no rate at all", { amount: "10", note: "Rewe", currency: "CHF" }, "rate"],
  ["a future date", { amount: "10", note: "Rewe", date: "2026-11-26" }, "date"],
  ["no amount", { amount: "0", note: "Rewe" }, "amount"],
]) {
  test(`both refuse: ${name}`, { skip }, async () => {
    const ledger = fixture();
    const old = await oldSheet(ledger, input);
    assert.notEqual(old.error, "");
    assert.equal(old.saved.transactions.length, 0);
    assert.deepEqual(buildEntry(ledger, newForm(ledger, input), { today: TODAY, lang: "zh" }), { ok: false, error: reason });
  });
}

// The same text pasted into the old sheet's field and into the Android amount: the same money, or both refuse.
const PASTED = ["1.239", "1,239", "1.239,50", "1,239.50", "12,5", "€ 12,50", "12,50 EUR", "5,123,000", "007", "0,05", "-5", "+5", "0", "abc", "1.2345", "1.234.56", "31.10.2026"];

test("a pasted amount is the old sheet's amount", { skip }, async () => {
  let refused = 0;
  for (const text of PASTED) {
    const ledger = fixture();
    const old = await oldSheet(ledger, { paste: text });
    const expression = pasteAmount(text, "EUR");
    if (expression === null) {
      refused += 1;
      assert.deepEqual([old.saved.transactions.length, old.error !== ""], [0, true], text);
      continue;
    }
    const built = buildEntry(ledger, { ...blankValue(ledger, TODAY), expression }, { today: TODAY, lang: "zh" });
    assert.equal(old.error, "", text);
    assert.equal(old.saved.transactions[0].amountMinor, built.transaction.amountMinor, text);
  }
  assert.equal(refused, 7);
});
