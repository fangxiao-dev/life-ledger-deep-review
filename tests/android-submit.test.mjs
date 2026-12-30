// revert(): taking back one change while keeping what was written after it (contract commit-entry, R29).
import test from "node:test";
import assert from "node:assert/strict";
import { revert } from "../ui/android/submit.js";

const clone = value => structuredClone(value);
// before → (change) → after → (someone else) → current; revert gives what must remain.
const back = (before, change, later = () => {}) => {
  const after = clone(before);
  change(after);
  const current = clone(after);
  later(current);
  return revert(before, after, current);
};

// Every array of the main record whose items have no id, or can repeat: three items each.
const LISTS = {
  "habits[].versions": [1, 2, 3].map(n => ({ effectiveDate: `2026-01-0${n}`, target: n })),
  "logs[].completed (repeats from an import)": ["h-1", "h-1", "h-2"],
  "weeklyGoals[] and dailyGoals[] as plain text": ["条目 1", "条目 1", "条目 2"],
  "quoteSettings.items": [1, 2, 3].map(n => ({ text: `条目 ${n}`, source: "" })),
  "longTermGoals[].events": [1, 2, 3].map(n => ({ type: "step", date: "2026-01-01", detail: `条目 ${n}` })),
  "planning.phases[].events": [{ type: "edited", date: "2026-01-01", detail: "" }, { type: "edited", date: "2026-01-01", detail: "" }, { type: "pinned", date: "2026-01-02", detail: "" }],
  "planning.invalidPhases": [{ name: 1 }, { name: 2 }, { name: 3 }],
  "ledger.settings.fixedIncomeSources": [1, 2, 3].map(n => ({ merchantKey: `m-${n}`, currency: "EUR", label: "条目", enabled: true })),
  "ledger.settings.ownerNames": ["A", "A", "B"],
  "ledger.meta.importBatches[].merges": [1, 2, 3].map(n => ({ txId: `t-${n}`, before: { note: "条目" } })),
  "ledger.meta.importBatches[].transferLinks": [1, 2, 3].map(n => ({ txIds: [`t-${n}`], hadTransfer: false })),
  "ledger.meta.importBatches[].learnedRules": [1, 2, 3].map(n => ({ key: `k-${n}`, after: "c-1" })),
  "insights items review.flaws": ["x", "x", "y"],
};

for (const [name, [x, y, z]] of Object.entries(LISTS)) {
  const extra = clone(z);
  const other = typeof z === "string" ? `${z}+` : { ...z, detail: "别处", text: "别处", effectiveDate: z.effectiveDate && "2026-02-01", txId: "t-9", later: true };
  test(`${name}: add, delete and reorder are taken back, a later item stays`, () => {
    const before = { list: [x, y] };
    const later = data => { data.list.push(other); };
    assert.deepEqual(back(before, data => { data.list.push(extra); }, later), { list: [x, y, other] });
    assert.deepEqual(back(before, data => { data.list.shift(); }, later), { list: [x, y, other] });
    assert.deepEqual(back(before, data => { data.list.reverse(); }, later), { list: [x, y, other] });
    assert.deepEqual(back({ list: [x, y, z] }, data => { data.list.splice(1, 1); }), { list: [x, y, z] });
  });
}

// The one case that cannot be told apart (see the shortcut note in submit.js).
test("an item without id edited here and again later leaves both texts, nothing is lost", () => {
  const before = { items: [{ text: "条目 1" }] };
  assert.deepEqual(back(before, d => { d.items[0].text = "条目 2"; }, d => { d.items[0].text = "条目 3"; }),
    { items: [{ text: "条目 1" }, { text: "条目 3" }] });
});

const tx = (id, extra) => ({ id, amountMinor: -100, currency: "EUR", note: "条目", ...extra });

test("a record deleted later stays deleted", () => {
  const before = { txs: [tx("t-1"), tx("t-2")] };
  assert.deepEqual(back(before, d => { d.txs[0].note = "改"; }, d => { d.txs.shift(); }), { txs: [tx("t-2")] });
});

test("a later value on the same record wins, the other fields are taken back", () => {
  const before = { txs: [tx("t-1")] };
  assert.deepEqual(back(before, d => { d.txs[0].note = "改"; d.txs[0].category = "c"; }, d => { d.txs[0].note = "后"; }),
    { txs: [tx("t-1", { note: "后" })] });
});

test("amount and currency of one entry are one value", () => {
  const before = { txs: [tx("t-1")] };
  const edit = d => { Object.assign(d.txs[0], { amountMinor: -500, currency: "CNY" }); };
  assert.deepEqual(back(before, edit, d => { d.txs[0].amountMinor = -700; }), { txs: [tx("t-1", { amountMinor: -700, currency: "CNY" })] });
  assert.deepEqual(back(before, edit, d => { d.txs[0].note = "后"; }), { txs: [tx("t-1", { note: "后" })] });
});

test("a day, a plan or a list created by the change keeps only what others wrote into it", () => {
  assert.deepEqual(back({ logs: {} }, d => { d.logs.day = { completed: [], mood: "好" }; }, d => { d.logs.day.completed.push("h-1"); }),
    { logs: { day: { completed: ["h-1"] } } });
  assert.deepEqual(back({}, d => { d.planning = { phases: [], note: "" }; }, d => { d.planning.note = "条目"; }),
    { planning: { phases: [], note: "条目" } });
  assert.deepEqual(back({}, d => { d.focusSessions = [{ id: "a" }]; }, d => { d.focusSessions.push({ id: "b" }); }),
    { focusSessions: [{ id: "b" }] });
  assert.deepEqual(back({ txs: [] }, d => { d.txs.push(tx("t-1")); }, d => { d.txs[0].note = "后"; }),
    { txs: [tx("t-1", { note: "后" })] }, "a new record edited since stays whole");
});

test("key order alone is no change (money pages rebuild the ledger on read)", () => {
  assert.deepEqual(back({ a: { x: 1, y: 2 } }, d => { d.a.x = 3; }, d => { d.a = { y: 2, x: 3 }; }), { a: { x: 1, y: 2 } });
});
