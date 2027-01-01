// R31: the same input through the old entry sheet (Web build, no network) and through the Android panel (android-dist)
// gives the same entry, the same learned rules and the same fixed items posted.
import assert from "node:assert/strict";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import "../core/ledger-core.js";
import { hasPlaywright, playwrightRoot, openView } from "./playwright-resolve.mjs";
import { serve } from "./helpers/static-server.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, toMoney } from "./helpers/android-page.mjs";
import { existingUser } from "./helpers/existing-user.mjs";
import { deleteDraft } from "./helpers/android-drafts.mjs";
import { blankValue } from "../ui/android/capture/money-draft.js";
import { pasteAmount } from "../core/money-expression.js";
import { buildEntry } from "../ui/android/capture/money-submit.js";

const skip = !hasPlaywright;
const L = globalThis.LifeLedgerLedger;
const TODAY = "2026-11-25";
const servers = [];
let browser, web, android, errors = [];
// Not the helper's ready(): it waits for habit cards, and the fixed clock is before the day the fixture's habits start.
const ready = page => page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && document.querySelector(".ll-android-nav .kit-add"));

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
  web = await openPage(fileURLToPath(new URL("../public/", import.meta.url)), { viewport: { width: 1280, height: 900 } });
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

function fixture({ accounts = 1, rates = {} } = {}) {
  const ledger = L.normalize(null, { lang: "zh" });
  if (accounts === 0) ledger.accounts.forEach(account => { account.archived = true; });
  if (accounts === 2) ledger.accounts.push({ ...ledger.accounts[0], id: "second", name: "Second" });
  Object.assign(ledger.meta.fxCache, rates);
  return ledger;
}
const category = (ledger, slug) => ledger.categories.find(item => item.defaultSlug === slug);
const categoryName = (ledger, slug) => L.localizedCategoryName(category(ledger, slug), "zh");
const give = (page, ledger) => page.evaluate(next => window.LifeLedgerData.update(data => { data.ledger = next; }), ledger);
const read = page => page.evaluate(() => structuredClone(window.LifeLedgerData.read().ledger));

// Types into the old sheet what `input` says, in the order a person would: note, category, the rest.
async function oldSheet(ledger, input) {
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
async function panel(ledger, input, { keep = false } = {}) {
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
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
  }
  await page.waitForTimeout(200); // the follow-up runs after the panel has closed
  return { saved: await read(page), error };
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
  ["another currency, picked again after the rate", () => fixture(), { amount: "10", note: "Rewe", currency: "USD", rate: "0,9", currencyAgain: true }],
  ["another currency, rate of the day", () => fixture({ rates: { "USD:2026-11-25": 0.91 } }), { amount: "10", note: "Rewe", currency: "USD" }],
  ["another currency, older rate", () => fixture({ rates: { "USD:2026-11-20": 0.93 } }), { amount: "10", note: "Rewe", currency: "USD" }],
  ["another currency on a weekend", () => fixture({ rates: { "USD:2026-11-20": 0.93 } }), { amount: "10", note: "Rewe", currency: "USD", date: "2026-11-22" }],
  ["past date", () => fixture(), { amount: "7", note: "Rewe", date: "2026-10-31" }],
];

for (const [name, make, input] of CASES) {
  test(`same entry as the old sheet: ${name}`, { skip }, async () => {
    errors = [];
    const ledger = make();
    const old = await oldSheet(ledger, input);
    const now = await panel(ledger, input);
    assert.deepEqual([old.error, now.error], ["", ""]);
    assert.equal(now.saved.transactions.length, 1);
    assert.deepEqual(comparable(now.saved), comparable(old.saved));
    assert.deepEqual(errors, []);
  });
}

for (const [name, input, says] of [
  ["no rate at all", { amount: "10", note: "Rewe", currency: "CHF" }, /汇率/],
  ["no amount", { amount: "0", note: "Rewe" }, /金额/],
  ["a rate typed before the date was changed", { amount: "10", note: "Rewe", currency: "CHF", rate: "0,9", rateFirst: true, date: "2026-10-31" }, /汇率/],
]) {
  test(`both refuse: ${name}`, { skip }, async () => {
    const ledger = fixture();
    const old = await oldSheet(ledger, input);
    const now = await panel(ledger, input);
    assert.notEqual(old.error, "");
    assert.match(now.error, says);
    assert.deepEqual([old.saved.transactions.length, now.saved.transactions.length], [0, 0]);
  });
}

test("a future date: the old sheet refuses it, the panel does not let it be picked", { skip }, async () => {
  const ledger = fixture();
  const input = { amount: "10", note: "Rewe", date: "2026-11-26" };
  const old = await oldSheet(ledger, input);
  assert.deepEqual([old.error !== "", old.saved.transactions.length], [true, 0]);
  const now = await panel(ledger, input);
  assert.deepEqual(now.saved.transactions.map(entry => entry.date), [TODAY]);
});

// This month's rent is due (the 1st).
function withRent() {
  const ledger = fixture();
  const account = ledger.accounts[0];
  ledger.recurring = L.upsertRecurringTemplate(ledger, { id: "rent", label: "Miete", note: "Miete", amountMinor: -50000, categoryId: category(ledger, "housing").id, accountId: account.id, dayOfMonth: 1 }).ledger.recurring;
  return ledger;
}
const posted = ledger => ledger.transactions.filter(entry => entry.recurringId).map(entry => [entry.date, entry.amountMinor, entry.categoryId]);
const autoDone = () => android.page.waitForFunction(() => window.LifeLedgerData.read().ledger.transactions.some(entry => entry.recurringId));

test("fixed items due are posted as after the old quick entry", { skip }, async () => {
  const ledger = withRent();
  const { page } = web;
  await openView(page, "today");
  await give(page, ledger);
  await page.evaluate(() => window.LifeLedgerTodayCards.show("spending"));
  await page.locator('[data-card="spending"] .tc-card-hit').click({ position: { x: 60, y: 16 } });
  await page.locator("#todayLedgerSheet.is-open input[name=quick]").fill("12 Rewe");
  await page.locator("#todayLedgerSheet [data-tls-save]").click();
  await page.waitForFunction(() => window.LifeLedgerData.read().ledger.transactions.some(entry => entry.recurringId));
  const old = posted(await read(page));
  await page.locator("#todayLedgerSheet [data-tls-close]").last().click();
  await openView(page, "ledger");
  await panel(ledger, { amount: "12", note: "Rewe" });
  await autoDone();
  assert.equal(old.length, 1);
  assert.deepEqual(posted(await read(android.page)), old);
});

// An old bank import filed under "Other" that is really this month's rent: repaired first, it counts as paid.
function withImportedRent() {
  const ledger = withRent();
  ledger.transactions = [{ id: "old", accountId: ledger.accounts[0].id, categoryId: category(ledger, "other").id, amountMinor: -50000, currency: "EUR",
    date: "2026-11-01", note: "Miete", source: "import", createdAt: 1, updatedAt: 1 }];
  return ledger;
}
async function freshStart(ledger) {
  const { page } = android;
  await give(page, ledger);
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.reload();
  await ready(page);
}

test("on a fresh start, without opening Money: the old import is repaired and nothing is posted twice", { skip }, async () => {
  const ledger = withImportedRent();
  await freshStart(ledger);
  const { saved } = await panel(ledger, { amount: "12", note: "Rewe" }, { keep: true });
  await android.page.waitForFunction(id => window.LifeLedgerData.read().ledger.transactions.find(entry => entry.id === "old").categoryId === id, category(ledger, "housing").id);
  await android.page.waitForTimeout(200);
  const now = await read(android.page);
  assert.equal(saved.transactions.length, 2);
  assert.deepEqual([now.transactions.length, posted(now)], [2, []]);
});

test("when the bank import script does not load, nothing is posted and the entry stays", { skip }, async () => {
  const ledger = withRent();
  const { page } = android;
  await page.route(/bank-import\.js/, route => route.abort());
  await freshStart(ledger);
  const { saved, error } = await panel(ledger, { amount: "12", note: "Rewe" }, { keep: true });
  await page.waitForTimeout(500);
  await page.unroute(/bank-import\.js/);
  assert.equal(error, "");
  assert.deepEqual([(await read(page)).transactions.length, posted(await read(page)), saved.transactions.length], [1, [], 1]);
});

// The same text pasted into the old sheet's field and read for the Android amount: the same money, or both refuse.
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
