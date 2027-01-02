// The pure logic behind the Android money form: category list, entry building, draft and the follow-up order.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import "../core/ledger-core.js";
import "../public/bank-import.js";
import { moneySource } from "./helpers/app-source.mjs";
import { categorySections, quickCategories, recentCategoryIds } from "../ui/android/capture/categories.js";
import { buildEntry, completeLedger, saveEntry, withGuess } from "../ui/android/capture/money-submit.js";
import { blankValue, moneyRules } from "../ui/android/capture/money-draft.js";
import { afterEntry, catchUp } from "../ui/android/capture/after-entry.js";

const L = globalThis.LifeLedgerLedger;
const TODAY = "2026-11-25";
const fresh = () => L.normalize(null, { lang: "zh" });
const idOf = (ledger, slug) => ledger.categories.find(category => category.defaultSlug === slug).id;
const typed = (ledger, patch) => ({ ...blankValue(ledger, TODAY), expression: "12.50", ...patch });

test("the category list is the old chooser's: search in three languages, recent first, then groups", () => {
  const sandbox = { crypto: { randomUUID: () => `vm-${Math.random().toString(16).slice(2)}` } };
  sandbox.window = sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(new URL("../core/ledger-core.js", import.meta.url), "utf8"), sandbox);
  vm.runInNewContext(moneySource(), sandbox);
  const ledger = fresh();
  ledger.categories.find(category => category.defaultSlug === "pets").archived = true;
  const recentIds = ["dining", "pets", "groceries", "transport", "housing", "health", "travel", "fees"].map(slug => idOf(ledger, slug));
  const plain = sections => sections.map(section => [section.id, section.items.map(category => category.id)]);
  for (const kind of ["expense", "income"]) {
    for (const query of ["", "超市", "lebensmittel", "Grocer", "  essen ", "zzz"]) {
      const old = sandbox.LifeLedgerMoneyUI.categoryPickerRows(ledger.categories, { query, kind, recentIds });
      // Copied out of the other realm before comparing.
      assert.deepEqual(plain(categorySections(ledger.categories, { query, kind, recentIds })), JSON.parse(JSON.stringify(plain(old))), `${kind} "${query}"`);
    }
  }
  const open = categorySections(ledger.categories, { kind: "expense", recentIds });
  assert.equal(open[0].id, "recent");
  assert.equal(open[0].items.length, 5);
  assert.equal(categorySections(ledger.categories, { kind: "expense", query: "超市", recentIds }).flatMap(s => s.items).length, 1);
});

test("recently used categories: newest first, none archived, five of the side the list shows", () => {
  const ledger = fresh();
  const slugs = ["dining", "pets", "groceries", "dining", "transport", "housing", "health", "travel"];
  ledger.transactions = slugs.map((slug, i) => ({ id: `t${i}`, categoryId: idOf(ledger, slug), createdAt: 100 - i, date: TODAY }));
  ledger.categories.find(category => category.defaultSlug === "pets").archived = true;
  assert.deepEqual(recentCategoryIds(ledger), ["dining", "groceries", "transport", "housing", "health", "travel"].map(slug => idOf(ledger, slug)));
  // An income category used last must not take one of the expense list's five places.
  ledger.transactions.unshift({ id: "pay", categoryId: idOf(ledger, "salary"), createdAt: 200, date: TODAY });
  const [recent] = categorySections(ledger.categories, { kind: "expense", recentIds: recentCategoryIds(ledger) });
  assert.deepEqual([recent.id, recent.items.length], ["recent", 5]);
});

test("the chips are six expense categories, or every income category", () => {
  const ledger = fresh();
  assert.deepEqual(quickCategories(ledger.categories, "expense").map(c => c.defaultSlug), ["dining", "groceries", "transport", "housing", "education", "health"]);
  assert.equal(quickCategories(ledger.categories, "income").length, 3);
});

test("an entry: sum, side from the category, fixed id, input untouched", () => {
  const ledger = fresh();
  const before = JSON.stringify(ledger);
  const built = buildEntry(ledger, typed(ledger, { expression: "4.80+7.70", note: " Rewe ", categoryId: idOf(ledger, "groceries") }), { today: TODAY, id: "fixed" });
  assert.equal(built.ok, true);
  assert.equal(built.transaction.id, "fixed");
  assert.equal(built.transaction.amountMinor, -1250);
  assert.equal(built.transaction.note, "Rewe");
  assert.equal(built.ledger.transactions.length, 1);
  assert.equal(built.ledger.meta.noteCategoryHints.rewe, idOf(ledger, "groceries"));
  assert.equal(JSON.stringify(ledger), before);
});

test("what cannot be saved says why", () => {
  const ledger = fresh();
  const why = patch => buildEntry(ledger, typed(ledger, patch), { today: TODAY }).error;
  assert.equal(why({ expression: "" }), "amount");
  assert.equal(why({ expression: "5-7" }), "amount");
  assert.equal(why({ date: "2026-11-26" }), "date");
  assert.equal(why({ currency: "CHF" }), "rate");
  const group = ledger.categories.find(category => category.isGroup);
  assert.equal(why({ categoryId: group.id }), "category");
});

test("no category: the fallback, marked to review, never learned; income has its own", () => {
  const ledger = fresh();
  for (const [kind, slug, sign] of [["expense", "other", -1], ["income", "other-income", 1]]) {
    const built = buildEntry(ledger, typed(ledger, { kind, note: "xyz" }), { today: TODAY });
    assert.equal(built.transaction.categoryId, idOf(ledger, slug));
    assert.equal(built.transaction.amountMinor, sign * 1250);
    assert.equal(built.transaction.categoryReason, "fallback: no matching category rule");
    assert.deepEqual(built.ledger.meta.noteCategoryHints, {});
  }
});

test("a picked category is learned only when asked", () => {
  const ledger = fresh();
  const picked = { note: "Bude", categoryId: idOf(ledger, "dining"), catTouched: true };
  assert.deepEqual(buildEntry(ledger, typed(ledger, picked), { today: TODAY }).ledger.meta.noteCategoryHints, {});
  assert.equal(buildEntry(ledger, typed(ledger, { ...picked, learn: true }), { today: TODAY }).ledger.meta.noteCategoryHints.bude, picked.categoryId);
});

test("another currency: typed rate first, then the cached one, and the amount the ledger counts is converted", () => {
  const ledger = fresh();
  ledger.meta.fxCache["USD:2026-11-24"] = 0.92;
  const usd = patch => buildEntry(ledger, typed(ledger, { currency: "USD", ...patch }), { today: TODAY }).transaction;
  assert.deepEqual([usd({ rate: "0,5" }).amountMinor, usd({ rate: "0,5" }).fxSource], [-625, "manual"]);
  assert.deepEqual([usd({}).amountMinor, usd({}).fxSource, usd({}).fxDate, usd({}).originalAmountMinor], [-1150, "estimate", "2026-11-24", -1250]);
  assert.equal(usd({ date: "2026-11-24" }).fxSource, "ecb");
});

test("the guess follows the note until a category or a side is chosen by hand", () => {
  const ledger = fresh();
  ledger.meta.noteCategoryHints.nebenjob = idOf(ledger, "side-income");
  const after = patch => withGuess({ ...blankValue(ledger, TODAY), ...patch }, ledger);
  assert.equal(after({ note: "Rewe" }).categoryId, idOf(ledger, "groceries"));
  assert.deepEqual([after({ note: "Nebenjob" }).kind, after({ note: "Nebenjob" }).categoryId], ["income", idOf(ledger, "side-income")]);
  assert.equal(after({ note: "Nebenjob", kindTouched: true }).categoryId, "");
  assert.equal(after({ note: "Rewe", kind: "income", kindTouched: true }).categoryId, "");
  assert.equal(after({ note: "", kind: "income" }).kind, "expense");
  const picked = after({ note: "Rewe", categoryId: idOf(ledger, "dining"), catTouched: true });
  assert.equal(picked.categoryId, idOf(ledger, "dining"));
});

// The contract's submit, reduced to what matters here: run the change on a copy and keep it only when it works.
function fakeSubmit(state, { fail = false } = {}) {
  const calls = [];
  const submit = async (key, change) => {
    calls.push(key);
    const next = structuredClone(state.data);
    try { change(next); } catch (error) { return { ok: false, error }; }
    if (fail) return { ok: false, error: new Error("disk") };
    state.data = next;
    return { ok: true };
  };
  return { submit, calls };
}

test("saving checks first, writes once per record id and reports a failed write", async () => {
  const state = { data: { ledger: fresh() } };
  const value = typed(state.data.ledger, {});
  const good = fakeSubmit(state);
  assert.deepEqual(await saveEntry({ submit: good.submit, ledger: state.data.ledger, value: { ...value, expression: "" }, recordId: "a", today: TODAY }), { ok: false, error: "amount" });
  assert.deepEqual(good.calls, []);
  const save = submit => saveEntry({ submit, ledger: state.data.ledger, value, recordId: "a", today: TODAY });
  assert.deepEqual(await save(fakeSubmit(state, { fail: true }).submit), { ok: false, error: "save" });
  assert.equal(state.data.ledger.transactions.length, 0);
  assert.deepEqual(await save(good.submit), { ok: true });
  assert.deepEqual(await save(good.submit), { ok: true });
  assert.deepEqual(state.data.ledger.transactions.map(entry => entry.id), ["a"]);
  assert.deepEqual(good.calls, ["money", "money"]);
});

// A ledger whose default categories were never stored: the form made them, and their ids are what gets written.
test("a category the form showed but nobody stored is stored with the same id", async () => {
  const { categories, ...bare } = fresh();
  for (const data of [{ ledger: bare }, { ledger: { ...bare, categories: [] } }, {}]) {
    const shown = completeLedger(data.ledger, "zh");
    for (const patch of [{ categoryId: idOf(shown, "dining"), catTouched: true }, { note: "Rewe", categoryId: idOf(shown, "groceries") }]) {
      const state = { data: structuredClone(data) };
      const value = typed(shown, patch);
      const save = submit => saveEntry({ submit, ledger: shown, value, recordId: "r", today: TODAY, lang: "zh" });
      assert.deepEqual(await save(fakeSubmit(state, { fail: true }).submit), { ok: false, error: "save" });
      assert.deepEqual(await save(fakeSubmit(state).submit), { ok: true }, "the retry, with the same ids");
      assert.equal(state.data.ledger.transactions[0].categoryId, value.categoryId);
      assert.deepEqual(state.data.ledger.categories.map(item => item.id).sort(), shown.categories.map(item => item.id).sort(), "none made twice");
    }
  }
});

// A ledger as an older version or a backup has it: some default categories are not there yet.
function lacking(slugs, patch = {}) {
  const full = fresh();
  return {
    ...full,
    categories: full.categories.filter(item => !slugs.includes(item.defaultSlug)).map(item => ({ ...item, ...patch[item.defaultSlug] })),
    meta: { ...full.meta, supplementedSlugs: (full.meta.supplementedSlugs || []).filter(slug => !slugs.includes(slug)) },
  };
}
const bySlug = ledger => Object.fromEntries(ledger.categories.map(item => [item.defaultSlug, item.id]));

test("a missing default category gets the same id every time; what is stored is the ledger's own", () => {
  const before = lacking(["pets", "travel"]);
  const first = completeLedger(before, "zh");
  assert.deepEqual(bySlug(completeLedger(structuredClone(before), "zh")), bySlug(first));
  assert.deepEqual(bySlug(completeLedger(before, "de")), bySlug(first), "also after a change of language");
  // A backup with the same category ids, renamed and archived since: it keeps every field of its own.
  const restored = { ...before, categories: before.categories.map(item => item.defaultSlug === "dining" ? { ...item, name: "Name 1", nameZh: "名称 1" }
    : item.defaultSlug === "health" ? { ...item, archived: true } : item) };
  const after = completeLedger(restored, "zh");
  for (const category of restored.categories) assert.deepEqual(after.categories.find(item => item.id === category.id), category);
  assert.deepEqual([bySlug(after).pets, bySlug(after).travel], [bySlug(first).pets, bySlug(first).travel]);
  assert.equal(after.categories.length, restored.categories.length + 2);
});

test("leaves filed under a group made just now point at that group, and it keeps its id", () => {
  const full = fresh();
  const flat = {
    ...full,
    categories: full.categories.filter(item => !item.isGroup).map(item => ({ ...item, parentId: "" })),
    meta: { ...full.meta, categoryGroupsV1: false, categoryGroupsV2: false },
  };
  const first = completeLedger(flat, "zh");
  const groups = first.categories.filter(item => item.isGroup).map(item => item.id);
  const filed = first.categories.filter(item => item.parentId);
  assert.ok(groups.length && filed.length);
  for (const leaf of filed) assert.ok(groups.includes(leaf.parentId), leaf.defaultSlug);
  assert.deepEqual(completeLedger(structuredClone(flat), "zh").categories.map(item => [item.id, item.parentId]), first.categories.map(item => [item.id, item.parentId]));
});

test("an entry written before and after a restore goes onto the record as it then is", async () => {
  const state = { data: { ledger: lacking(["pets"]) } };
  const book = async (ledger, recordId, meanwhile = () => {}) => {
    const shown = completeLedger(ledger, "zh");
    meanwhile();
    const value = typed(shown, { categoryId: idOf(shown, "pets"), catTouched: true });
    assert.deepEqual(await saveEntry({ submit: fakeSubmit(state).submit, ledger: shown, value, recordId, today: TODAY, lang: "zh" }), { ok: true });
    return value.categoryId;
  };
  const first = await book(state.data.ledger, "one");
  state.data = { ledger: lacking(["pets"], { dining: { name: "Name 1", nameZh: "名称 1" } }) };
  const restored = structuredClone(state.data.ledger.categories);
  assert.equal(await book(state.data.ledger, "two"), first);
  for (const category of restored) assert.deepEqual(state.data.ledger.categories.find(item => item.id === category.id), category);
  // Changed between what the form read and the write: the write starts from the record, not from the form's copy.
  state.data = { ledger: lacking(["pets"]) };
  await book(state.data.ledger, "three", () => { state.data.ledger.categories.find(item => item.defaultSlug === "health").name = "Name 2"; });
  assert.equal(state.data.ledger.categories.find(item => item.defaultSlug === "health").name, "Name 2");
});

// The money rules of the draft session over one ledger; the row is kept as the database would, as a copy.
const rulesFor = (ledger, ids = ["r1", "r2", "r3"]) => {
  let next = 0;
  return moneyRules({ ledger: () => ledger, today: () => TODAY, newId: () => ids[next++] });
};
const after = (rules, ...patches) => structuredClone(patches.reduce((row, patch) => rules.change(row, patch), rules.fresh()));

test("a row keeps what was touched, with its date and id; the rest is worked out at each opening", () => {
  const ledger = fresh();
  const rules = rulesFor(ledger);
  const row = after(rules, { expression: "23" }, { note: "Rewe" });
  assert.deepEqual(row, { recordId: "r1", date: TODAY, values: { expression: "23", currency: "EUR", note: "Rewe" } });
  assert.equal(rules.view(row).categoryId, idOf(ledger, "groceries"));
  ledger.accounts.push({ id: "second", name: "Konto 2" });
  ledger.accounts[0].archived = true;
  assert.equal(rules.view(row).accountId, "second");
});

test("an amount, a note or a day picked by hand is a draft; choices alone are none", () => {
  const rules = rulesFor(fresh());
  const holds = (...patches) => rules.holds(after(rules, ...patches));
  assert.deepEqual([holds({ expression: "1" }), holds({ note: "n" }), holds({ date: "2026-11-20" }), holds({ date: TODAY })], [true, true, true, true]);
  assert.equal(holds({ kind: "income", kindTouched: true, categoryId: "", catTouched: false }), false);
  assert.equal(holds({ accountId: "a" }, { currency: "USD", rate: "", expression: "" }, { rate: "0.9" }, { learn: true }), false);
  assert.equal(holds({ expression: "1" }, { expression: "" }), false);
  assert.equal(holds({ date: "2026-11-20" }, { date: null }), false, "using today takes the picked day back");
  assert.deepEqual(after(rules, { expression: "1" }, { date: "2026-11-20" }, { date: null }).date, TODAY);
});

test("the currency of a typed amount and the side of a picked category stay as they were", () => {
  const ledger = fresh();
  const rules = rulesFor(ledger);
  const amount = after(rules, { expression: "23" });
  const picked = after(rules, { categoryId: idOf(ledger, "side-income"), catTouched: true, kind: "income", kindTouched: true }, { expression: "1" });
  ledger.settings.defaultCurrency = "JPY";
  assert.equal(rules.view(amount).currency, "EUR");
  assert.deepEqual([rules.view(picked).kind, rules.view(picked).categoryId], ["income", idOf(ledger, "side-income")]);
  const dining = after(rules, { note: "Nebenjob" }, { categoryId: idOf(ledger, "dining"), catTouched: true });
  ledger.meta.noteCategoryHints.nebenjob = idOf(ledger, "side-income");
  assert.deepEqual([rules.view(dining).kind, rules.view(dining).categoryId], ["expense", idOf(ledger, "dining")]);
});

test("a row whose entry is saved is done", () => {
  const ledger = fresh();
  const rules = rulesFor(ledger);
  const row = after(rules, { expression: "1" });
  assert.equal(rules.done(row), false);
  ledger.transactions = [{ id: "r1" }];
  assert.equal(rules.done(row), true);
});

test("a broken or outdated row never brings in values that cannot exist", () => {
  const ledger = fresh();
  const rules = rulesFor(ledger);
  for (const row of [undefined, null, "text", [], {}, { recordId: 7, date: TODAY, values: {} }, { recordId: "r", date: TODAY, values: "no" }, { recordId: "r", values: {} }]) {
    assert.equal(rules.valid(row), false, JSON.stringify(row));
  }
  const broken = { expression: "5+-2", kind: "other", categoryId: "gone", accountId: "gone", currency: "€", note: 4 };
  assert.deepEqual(rules.view({ recordId: "r", date: "soon", values: broken }), blankValue(ledger, TODAY));
  for (const date of ["2026-13-45", "2026-02-30", "2026-11-26", 20261101, null]) {
    assert.equal(rules.view({ recordId: "r", date, values: {} }).date, TODAY, String(date));
  }
});

test("a restored expression is cut to the currency, so what is shown is what gets booked", () => {
  const ledger = fresh();
  const rules = rulesFor(ledger);
  const stored = values => rules.view({ recordId: "r", date: TODAY, values });
  const euro = stored({ expression: "1.239+2.5" });
  assert.equal(euro.expression, "1.23+2.5");
  assert.equal(buildEntry(ledger, euro, { today: TODAY }).transaction.amountMinor, -373);
  assert.equal(stored({ expression: "4.80+7.70", currency: "JPY" }).expression, "4+7");
  ledger.settings.perEntryCurrency = false;
  ledger.settings.defaultCurrency = "JPY";
  assert.equal(stored({ expression: "9.99" }).expression, "9");
});

test("without the per-entry choice an amount typed in another currency is not booked as the new one", () => {
  const ledger = fresh();
  const rules = rulesFor(ledger);
  const row = after(rules, { expression: "23" }, { note: "Notiz" }, { date: "2026-11-20" });
  ledger.settings.perEntryCurrency = false;
  ledger.settings.defaultCurrency = "JPY";
  const value = rules.view(row);
  assert.deepEqual([value.currency, value.expression, value.note, value.date], ["JPY", "", "Notiz", "2026-11-20"]);
  assert.equal(rules.view(rules.change(row, { expression: "500" })).expression, "500");
  ledger.settings.defaultCurrency = "EUR";
  assert.equal(rules.view(row).expression, "23", "back to the currency it was typed in");
});

test("a typed rate is for one currency, day and default currency; under any other it counts as not typed", () => {
  const ledger = fresh();
  const rules = rulesFor(ledger);
  const usd = [{ expression: "10" }, { currency: "USD", expression: "10" }];
  const row = after(rules, ...usd, { rate: "0,9" });
  const rate = changed => rules.view(changed).rate;
  const then = patch => rules.change(row, patch);
  assert.equal(buildEntry(ledger, rules.view(row), { today: TODAY }).transaction.amountMinor, -900);
  assert.equal(rate(then({ date: "2026-11-20" })), "", "another day");
  assert.equal(buildEntry(ledger, rules.view(then({ date: "2026-11-20" })), { today: TODAY }).error, "rate", "said, not booked at that rate");
  assert.equal(rate(rules.change(then({ date: "2026-11-20" }), { date: TODAY })), "0,9", "the day it was typed for, again: it is back");
  const past = after(rules, ...usd, { date: "2026-11-20" }, { rate: "0,9" });
  assert.equal(rate(past), "0,9");
  assert.equal(rate(rules.change(past, { date: null })), "", "using today instead of the picked day");
  assert.equal(rate(then({ currency: "USD", expression: "10" })), "0,9", "the same currency picked again");
  assert.equal(rate(then({ currency: "CNY", expression: "10" })), "", "another currency");
  assert.equal(rate(rules.change(then({ currency: "CNY", expression: "10" }), { rate: "0,13" })), "0,13");
  ledger.settings.defaultCurrency = "JPY";
  assert.deepEqual([rules.view(row).expression, rules.view(row).currency, rate(row)], ["10", "USD", ""], "another default currency");
  ledger.settings.defaultCurrency = "EUR";
  assert.equal(rate(row), "0,9");
});

test("a typed rate on an untouched date stays over midnight, and the entry keeps its day", () => {
  const ledger = fresh();
  let day = TODAY;
  const rules = moneyRules({ ledger: () => ledger, today: () => day, newId: () => "r" });
  const row = [{ expression: "10" }, { currency: "USD", expression: "10" }, { rate: "0,9" }].reduce((next, patch) => rules.change(next, patch), rules.fresh());
  day = "2026-11-26";
  assert.deepEqual([rules.view(row).date, rules.view(row).rate], [TODAY, "0,9"]);
  assert.equal(rules.view(rules.change(row, { note: "n" })).rate, "0,9");
});

test("the converted amount must still be a positive amount the ledger can count", () => {
  const ledger = fresh();
  const why = patch => buildEntry(ledger, typed(ledger, patch), { today: TODAY }).error;
  assert.equal(why({ expression: "0.03", currency: "CNY", rate: "0.13" }), "converted");
  assert.equal(why({ expression: "9999999999999", currency: "USD", rate: "10" }), "converted");
  assert.equal(why({ expression: "1", currency: "USD", rate: "1e999" }), "converted");
  assert.equal(why({ expression: "0.04", currency: "CNY", rate: "0.13" }), undefined);
});

// An old import filed under "Other" that is really this month's rent.
function rentLedger() {
  const ledger = fresh();
  const account = ledger.accounts[0];
  ledger.recurring = L.upsertRecurringTemplate(ledger, { id: "rent", label: "Miete", note: "Miete", amountMinor: -50000, categoryId: idOf(ledger, "housing"), accountId: account.id, dayOfMonth: 1 }).ledger.recurring;
  ledger.transactions = [{ id: "old", accountId: account.id, categoryId: idOf(ledger, "other"), amountMinor: -50000, currency: "EUR", date: "2026-11-01", note: "Miete", source: "import", createdAt: 1, updatedAt: 1 }];
  return ledger;
}

test("old imports are repaired before fixed items are posted", () => {
  const next = catchUp(rentLedger(), { today: TODAY, lang: "zh" });
  assert.equal(next.transactions.length, 1, "nothing posted twice");
  assert.equal(next.transactions[0].categoryId, idOf(next, "housing"));
  // The other order would book the rent again: the reason this order is fixed.
  assert.equal(L.autoPostDueMonthlyRecurring(rentLedger(), { today: TODAY }).transactions.length, 1);
});

test("fixed items post when due; the sample never posts; nothing to do returns null", () => {
  const due = rentLedger();
  due.transactions = [];
  assert.equal(catchUp(due, { today: TODAY }).transactions.length, 1);
  assert.equal(catchUp(due, { today: TODAY, demo: true }), null);
  assert.equal(catchUp(fresh(), { today: TODAY }), null);
});

test("a script that does not load changes nothing", async () => {
  const state = { data: { ledger: rentLedger() } };
  const failed = fakeSubmit(state);
  assert.deepEqual(await afterEntry({ submit: failed.submit, loadMoney: () => Promise.reject(new Error("offline")), today: TODAY }), { ok: false });
  assert.deepEqual(failed.calls, []);
  const good = fakeSubmit(state);
  assert.deepEqual(await afterEntry({ submit: good.submit, loadMoney: async () => {}, today: TODAY }), { ok: true });
  assert.deepEqual(good.calls, ["money-followup"]);
  assert.equal(state.data.ledger.transactions[0].categoryId, idOf(state.data.ledger, "housing"));
});
