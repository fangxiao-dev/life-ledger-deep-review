// The app completing an older ledger is no edit: what the Android entry paths note in `times`, with the real store,
// ledger code and submit.
import test from "node:test";
import assert from "node:assert/strict";

const values = new Map();
let full = false;
globalThis.localStorage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => { if (full) throw new Error("full"); values.set(key, String(value)); },
  removeItem: key => values.delete(key),
};

await import("../core/ledger-core.js");
await import("../public/bank-import.js");
const store = await import("../core/store.js");
const config = await import("../core/config.js");
const { submit } = await import("../ui/android/submit.js");
const { saveEntry, keepLedger } = await import("../ui/android/capture/money-submit.js");
const { afterEntry } = await import("../ui/android/capture/after-entry.js");
const { saveDay } = await import("../ui/android/capture/mood-submit.js");
const { blankValue } = await import("../ui/android/capture/money-draft.js");
globalThis.LifeLedgerCore = { store, config };
store.onLocalSaveError(() => {});

const L = globalThis.LifeLedgerLedger;
const TODAY = "2026-11-25";
const clone = value => JSON.parse(JSON.stringify(value));

// A ledger from before some fields existed: one fixed item is due, and no account or category is complete.
function oldLedger({ accounts = true } = {}) {
  const { categories } = L.normalize(null, { lang: "zh" });
  const category = categories.find(item => item.defaultSlug === "housing").id;
  return {
    ...(accounts ? { accounts: [{ id: "a", name: "Bank" }] } : {}),
    categories: categories.slice(0, -2).map(({ isGroup, parentId, ...rest }) => rest),
    budgets: [{ month: "2026-11", categoryId: category, limitMinor: 100 }],
    recurring: [{ id: "rent", accountId: "a", categoryId: category, amountMinor: -50000, currency: "EUR", note: "Rent", dayOfMonth: 1 }],
    transactions: [],
  };
}
function start(ledger) {
  full = false;
  store.replaceState(clone({ habits: [], logs: {}, meta: {}, ledger }));
  store.writeLocal();
}
const entry = () => {
  const shown = L.normalize(store.getState().ledger, { lang: "zh" });
  const value = { ...blankValue(shown, TODAY), expression: "12.50", note: "Rewe", learn: true,
    categoryId: shown.categories.find(item => item.defaultSlug === "groceries").id, catTouched: true };
  return saveEntry({ submit, ledger: shown, value, recordId: "r", today: TODAY, lang: "zh" });
};
// The ledger records the app completes; the posted fixed item is allowed its own time.
const noted = () => ["accounts", "categories", "budgets", "settings"].filter(name => store.getState().times?.ledger?.[name] !== undefined);
const onDisk = () => JSON.parse(values.get(config.STORAGE_KEY));

const PATHS = {
  "an entry": entry,
  "money-setup": () => keepLedger({ submit, lang: "zh" }),
  "the follow-up": () => afterEntry({ submit, loadMoney: async () => {}, today: TODAY, lang: "zh" }),
};

for (const [name, run] of Object.entries(PATHS)) {
  for (const accounts of [true, false]) {
    test(`${name} on an older ledger ${accounts ? "" : "without accounts "}notes no record the app completed`, async () => {
      start(oldLedger({ accounts }));
      assert.deepEqual(await run(), { ok: true });
      assert.ok(store.getState().ledger.budgets[0].id, "the ledger was completed");
      assert.deepEqual(noted(), []);
      assert.deepEqual(onDisk(), clone(store.getState()));
      // A deliberate change is still noted.
      await submit("rename", data => {
        data.ledger = { ...data.ledger, accounts: data.ledger.accounts.map(account => ({ ...account, name: "Mine" })) };
      });
      assert.deepEqual(noted(), ["accounts"]);
    });
  }

  test(`${name} that fails to save takes everything back, and the next save notes only the user's change`, async () => {
    start(oldLedger());
    const before = clone(store.getState().ledger);
    full = true;
    assert.equal((await run()).ok, false);
    assert.deepEqual(clone(store.getState().ledger), before);
    assert.equal(store.getState().times?.ledger, undefined);
    full = false;
    await submit("note", data => { data.logs = { [TODAY]: { completed: [], note: "n" } }; });
    assert.deepEqual(Object.keys(store.getState().times), ["logs"]);
    assert.deepEqual(await run(), { ok: true });
    assert.deepEqual(noted(), []);
  });
}

test("a mood and a tick note only themselves, and a save that fails notes nothing", async () => {
  start(oldLedger());
  store.replaceState({ ...store.getState(), habits: [{ id: "h", active: true, versions: [{ effectiveDate: "2026-01-01" }] }],
    logs: { [TODAY]: { completed: ["old"], note: "kept" } } });
  store.writeLocal();
  const before = clone(store.getState());
  const row = { date: TODAY, values: { mood: "good", habits: { h: true } }, seen: { mood: "", habits: { h: false } } };
  const run = () => saveDay({ submit, data: store.getState(), row });
  full = true;
  assert.equal((await run()).ok, false);
  assert.deepEqual(clone(store.getState().logs), before.logs);
  assert.deepEqual(store.getState().times, before.times);
  full = false;
  assert.deepEqual(await run(), { ok: true });
  const { times } = store.getState();
  assert.deepEqual(Object.keys(times), ["logs", "done"]);
  assert.deepEqual(Object.keys(times.logs["2026-11"]["-25"]), ["mood"]);
  assert.deepEqual(Object.keys(times.done), ["h"]);
  assert.deepEqual(onDisk(), clone(store.getState()));
});
