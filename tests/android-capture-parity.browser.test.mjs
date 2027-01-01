// R31: the same input through the old entry sheet (Web build, no network) and through the Android panel (android-dist)
// gives the same entry and the same learned rules. Refusals, fixed items and pasting: android-capture-parity-after.
import assert from "node:assert/strict";
import test from "node:test";
import { skip, errors, fixture, category, oldSheet, panel, comparable } from "./helpers/capture-parity.mjs";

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
    errors.length = 0;
    const ledger = make();
    const old = await oldSheet(ledger, input);
    const now = await panel(ledger, input);
    assert.deepEqual([old.error, now.error], ["", ""]);
    assert.equal(now.saved.transactions.length, 1);
    assert.deepEqual(comparable(now.saved), comparable(old.saved));
    assert.deepEqual(errors, []);
  });
}
