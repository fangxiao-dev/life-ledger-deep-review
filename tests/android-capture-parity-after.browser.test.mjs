// R31, beyond the same entry (android-capture-parity): what both refuse, the fixed items posted after an entry and what a
// pasted amount becomes.
import assert from "node:assert/strict";
import test from "node:test";
import { openView } from "./playwright-resolve.mjs";
import { blankValue } from "../ui/android/capture/money-draft.js";
import { pasteAmount } from "../core/money-expression.js";
import { buildEntry } from "../ui/android/capture/money-submit.js";
import { skip, L, TODAY, web, android, ready, fixture, category, give, read, oldSheet, panel } from "./helpers/capture-parity.mjs";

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
