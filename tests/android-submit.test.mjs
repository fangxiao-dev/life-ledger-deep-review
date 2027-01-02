// revert(): taking back one change while keeping what was written after it (contract commit-entry, R29).
import test from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { revert } from "../ui/android/submit.js";

globalThis.window ??= globalThis; // the ledger's classic script publishes on window
await import("../core/ledger-core.js");
const { createBackup, importedPayload } = await import("../core/backup.js");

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

test("a record written since stays whole, one nobody wrote is taken back", () => {
  const before = { txs: [tx("t-1"), tx("t-2")] };
  const edit = d => { for (const item of d.txs) Object.assign(item, { amountMinor: -500, currency: "CNY", note: "改" }); };
  assert.deepEqual(back(before, edit, d => { d.txs[0].note = "后"; }),
    { txs: [tx("t-1", { amountMinor: -500, currency: "CNY", note: "后" }), tx("t-2")] });
});

test("with nothing written since, the record is what it was (the save time aside)", () => {
  const before = { habits: [], meta: { updatedAt: 1 } };
  const after = { habits: [{ id: "h-1" }], meta: { updatedAt: 1 }, ledger: { categories: [{ id: "c" }], accounts: [], transactions: [] } };
  assert.deepEqual(revert(before, after, { ...clone(after), meta: { updatedAt: 2 } }), { habits: [], meta: { updatedAt: 2 } });
});

test("a day, a plan or a list created by the change keeps only what others wrote into it", () => {
  assert.deepEqual(back({ logs: {} }, d => { d.logs.day = { completed: [], mood: "好" }; }, d => { d.logs.day.completed.push("h-1"); }),
    { logs: { day: { completed: ["h-1"] } } });
  assert.deepEqual(back({}, d => { d.planning = { phases: [], note: "" }; }, d => { d.planning.note = "条目"; }),
    { planning: { phases: [], note: "条目", currentPhaseId: "" } });
  assert.deepEqual(back({}, d => { d.focusSessions = [{ id: "a" }]; }, d => { d.focusSessions.push({ id: "b" }); }),
    { focusSessions: [{ id: "b" }] });
  assert.deepEqual(back({ txs: [] }, d => { d.txs.push(tx("t-1")); }, d => { d.txs[0].note = "后"; }),
    { txs: [tx("t-1", { note: "后" })] }, "a new record edited since stays whole");
});

test("key order alone is no change (money pages rebuild the ledger on read)", () => {
  assert.deepEqual(back({ a: { x: 1, y: 2 } }, d => { d.a.x = 3; }, d => { d.a = { y: 2, x: 3 }; }), { a: { x: 1, y: 2 } });
});

const version = (effectiveDate, target) => ({ effectiveDate, target, frequency: "daily" });

test("a habit version or other list item added here and edited since stays whole", () => {
  const before = { habits: [{ id: "h-1", versions: [version("2026-01-01", 1)] }] };
  const out = back(before, d => { d.habits[0].versions.push(version("2026-12-30", 20)); }, d => { d.habits[0].versions[1].target = 30; });
  assert.deepEqual(out.habits[0].versions, [version("2026-01-01", 1), version("2026-12-30", 30)]);
});

test("logs.<day>: fields are separate, so a failed mood goes even when the new day was checked in meanwhile", () => {
  const out = back({}, d => { d.logs = { day: { completed: [], mood: "好", moodReason: "条目", note: "" } }; }, d => { d.logs.day.completed.push("h-1"); d.logs.day.note = "后"; });
  assert.deepEqual(out, { logs: { day: { completed: ["h-1"], note: "后" } } });
});

// The keyed records whose fields depend on each other (RECORD_MAPS), with a later edit of one field.
const KEYED = [
  ["weeklyReviews", { score: 3, text: "条目", savedAt: 1 }, "score", 4],
  ["insights/weeks", { importedAt: 1, items: [] }, "importedAt", 2],
  ["insights/marks", { mark: "", kept: false, updatedAt: 1 }, "kept", true],
  ["health/sleep", { asleep: 400, deep: 60, bed: "23:00", wake: "07:00" }, "asleep", 410],
  ["ledger/meta/bankImportByAccount", { presetId: "p", mapping: {} }, "presetId", "q"],
  ["ledger/meta/bankStatementClosing", { closingBalanceMinor: 100, asOfDate: "2026-01-01" }, "closingBalanceMinor", 200],
];
for (const [map, record, field, later] of KEYED) {
  test(`${map}.<key>: a record created here and edited since stays whole`, () => {
    const names = map.split("/");
    const at = data => names.reduce((node, name) => (node[name] ||= {}), data);
    const current = back({}, d => { at(d).k = clone(record); }, d => { at(d).k[field] = later; });
    assert.deepEqual(at(current).k, { ...record, [field]: later });
    assert.equal(at(back({}, d => { at(d).k = clone(record); }, d => { at(d).other = clone(record); })).k, undefined, "untouched, it is taken back");
  });
}

test("a list or keyed container deleted here and written again since gets its old content back", () => {
  assert.deepEqual(back({ dailyGoals: { day: ["条目 1"] } }, d => { delete d.dailyGoals.day; }, d => { d.dailyGoals.day = ["条目 2"]; }),
    { dailyGoals: { day: ["条目 1", "条目 2"] } });
  assert.deepEqual(back({ logs: { day: { completed: ["h-1"], note: "条目" } } }, d => { delete d.logs.day; }, d => { d.logs.day = { mood: "好" }; }),
    { logs: { day: { completed: ["h-1"], note: "条目", mood: "好" } } });
});

// Existing records written by both: the later write stays whole, no mix of the two.
const WRITTEN_TWICE = [
  ["a bank balance and its date", d => d.ledger.meta.bankStatementClosing.a,
    { closingBalanceMinor: 100, asOfDate: "2026-01-31" }, { closingBalanceMinor: 200, asOfDate: "2026-02-28" }, { closingBalanceMinor: 300, asOfDate: "2026-02-28" },
    value => ({ ledger: { meta: { bankStatementClosing: { a: value } } } })],
  ["a habit version", d => d.habits[0], ...[["check", 1], ["measured", 30], ["measured", 40]].map(([trackingMode, target]) => ({ id: "h-1", versions: [{ ...version("2026-01-01", target), trackingMode }] })),
    value => ({ habits: [value] })],
  ["a weekly review", d => d.weeklyReviews.w, { score: 1, text: "条目 1", savedAt: 1 }, { score: 2, text: "条目 2", savedAt: 2 }, { score: 5, text: "条目 2", savedAt: 2 },
    value => ({ weeklyReviews: { w: value } })],
  ["an insight mark written again after a delete", d => d.insights.marks.m, { mark: "a", kept: true, updatedAt: 1 }, undefined, { mark: "b", updatedAt: 2 },
    value => ({ insights: { marks: value ? { m: value } : {} } })],
];
for (const [name, , first, mine, later, wrap] of WRITTEN_TWICE) {
  test(`${name}: written since, it stays whole`, () => {
    assert.deepEqual(revert(wrap(first), wrap(mine), wrap(later)), wrap(later));
    assert.deepEqual(revert(wrap(first), wrap(mine), wrap(clone(mine))), wrap(first));
  });
}

const L = globalThis.LifeLedgerLedger;
const addEntry = (ledger, id) => {
  const category = ledger.categories.find(item => item.kind === "expense" && !item.isGroup && item.parentId);
  ledger.transactions.push(tx(id, { accountId: ledger.accounts[0].id, categoryId: category.id, date: "2026-12-30" }));
};
for (const [name, start] of [["no ledger", undefined], ["an empty ledger", L.emptyLedger()]]) {
  test(`starting from ${name} with an entry added since, all default categories and the account stay`, () => {
    const out = back(start ? { ledger: start } : {}, d => { d.ledger = L.normalize(d.ledger, { lang: "zh" }); addEntry(d.ledger, "t-1"); },
      d => addEntry(d.ledger, "t-2"));
    let ledger = out.ledger;
    for (let load = 0; load < 3; load += 1) ledger = L.normalize(ledger, { lang: "zh" });
    const fresh = L.normalize(undefined, { lang: "zh" });
    assert.equal(ledger.categories.length, fresh.categories.length);
    assert.deepEqual(ledger.transactions.map(item => item.id), ["t-2"]);
    assert.ok(ledger.accounts.some(item => item.id === ledger.transactions[0].accountId));
    assert.ok(ledger.categories.some(item => item.id === ledger.transactions[0].categoryId));
  });
}

test("an account added here and used since stays; with no other ledger write it goes", () => {
  const before = { ledger: { categories: [], accounts: [{ id: "a-1" }], transactions: [] } };
  const add = d => { d.ledger.accounts.push({ id: "a-2" }); };
  assert.deepEqual(back(before, add, d => { d.ledger.transactions.push(tx("t", { accountId: "a-2" })); }).ledger.accounts, [{ id: "a-1" }, { id: "a-2" }]);
  assert.deepEqual(back(before, add), before);
});

const { repairPlanning, validPlanning } = await import("../core/planning.js");
const { removeHabit } = await import("../core/habits.js");
const { versionFromDraft, writeVersion } = await import("../core/habit-versions.js");
const insights = await import("../core/insights.js");

const exportable = data => importedPayload(JSON.parse(JSON.stringify(createBackup("all", { state: clone(data), storage: { getItem: () => null }, suffix: "" })))).data;

test("a current phase closed meanwhile is not current again, and the backup still opens", () => {
  const phase = (id, status = "active") => ({ id, name: id, focus: "", startDate: "2026-01-01", endDate: "2026-02-01", status, events: [] });
  const before = { habits: [], logs: {}, planning: { phases: [phase("p1"), phase("p2")], currentPhaseId: "p1", note: "", updatedAt: 1 } };
  const out = back(before, d => { d.planning.currentPhaseId = "p2"; }, d => { d.planning.phases[0] = phase("p1", "closed"); });
  assert.equal(out.planning.currentPhaseId, "");
  assert.ok(validPlanning(out.planning));
  assert.equal(exportable(out).planning.phases.length, 2);
  assert.equal("planning" in back({}, d => { d.note = 1; }, d => { d.other = 1; }), false, "no plan is made up");
});

for (const [name, change] of [["moved to another category", (ledger, other) => { ledger.transactions[0].categoryId = other; }], ["deleted", ledger => { ledger.transactions = []; }]]) {
  test(`an entry ${name} comes back with the category and group deleted meanwhile`, () => {
    const ledger = L.normalize(undefined, { lang: "zh" });
    addEntry(ledger, "t-0");
    const used = ledger.transactions[0].categoryId;
    const other = ledger.categories.find(item => item.kind === "expense" && !item.isGroup && item.id !== used).id;
    const out = back({ ledger }, d => change(d.ledger, other), d => { d.ledger.categories = d.ledger.categories.filter(item => item.id !== used); }).ledger;
    assert.equal(out.transactions[0].categoryId, used);
    assert.ok(out.categories.some(item => item.id === used));
  });
}

test("a deleted recurring item comes back with its category deleted meanwhile, and posts into it", () => {
  const ledger = L.normalize(undefined, { lang: "zh" });
  const category = ledger.categories.find(item => item.kind === "expense" && !item.isGroup).id;
  ledger.recurring = [{ id: "r1", label: "条目", accountId: ledger.accounts[0].id, categoryId: category, amountMinor: -100, currency: "EUR", dayOfMonth: 1, cadence: "monthly" }];
  const out = back({ ledger }, d => { d.ledger.recurring = []; }, d => { d.ledger = L.deleteCategory(d.ledger, category); }).ledger;
  assert.deepEqual(out.recurring.map(item => item.id), ["r1"]);
  assert.ok(out.categories.some(item => item.id === category));
  const posted = L.autoPostDueMonthlyRecurring(out, { today: "2026-12-30" }).ledger;
  assert.equal(posted.transactions.length, 1);
  assert.ok(posted.categories.some(item => item.id === posted.transactions[0].categoryId));
});

test("a deleted entry comes back with its account", () => {
  const before = { ledger: { categories: [], accounts: [{ id: "a-1" }, { id: "a-2" }], transactions: [tx("t", { accountId: "a-2" })] } };
  const out = back(before, d => { d.ledger.transactions = []; }, d => { d.ledger.accounts.pop(); });
  assert.deepEqual(out, before);
});

test("focus and quote settings saved since stay as saved", () => {
  const focus = (preset, focusMinutes, breakMinutes) => ({ preset, focusMinutes, breakMinutes });
  assert.deepEqual(revert({ focusSettings: focus("classic", 25, 5) }, { focusSettings: focus("deep", 50, 10) }, { focusSettings: focus("custom", 50, 8) }),
    { focusSettings: focus("custom", 50, 8) });
  const quotes = (mode, ...texts) => ({ quoteSettings: { mode, items: texts.map(text => ({ text, source: "" })) } });
  assert.deepEqual(revert(quotes("auto"), quotes("custom", "a"), quotes("custom", "a", "b")), quotes("custom", "a", "b"));
});

// Random runs over the whole record: before, one change, one change made meanwhile, written the way the app writes
// them. Fixed seed, so a failure repeats.
function random(seed) {
  let state = seed;
  const next = n => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  next.pick = list => list[next(list.length)];
  return next;
}
const DAYS = ["2026-01-01", "2026-01-02", "2026-01-03"];
const habit = id => ({ id, name: `习惯 ${id}`, active: true, versions: [version(DAYS[0], 1)] });
const emptyRecord = () => ({
  habits: [], logs: {}, reviews: {}, dailyGoals: {}, weeklyGoals: {}, longTermGoals: [], weeklyOutputs: {}, weeklyReviews: {},
  focusSessions: [], focusSettings: { preset: "classic", focusMinutes: 25, breakMinutes: 5 }, meta: { updatedAt: 1 },
});
const isSpend = item => item.kind === "expense" && !item.isGroup;

// The money writes go through ledger-core, as the money pages do.
const money = d => L.normalize(d.ledger, { lang: "zh" });
const draft = (ledger, r, tag) => ({ accountId: r.pick(ledger.accounts).id, categoryId: r.pick(ledger.categories.filter(isSpend)).id,
  amountMinor: -1 - r(900), date: r.pick(DAYS), note: tag });
const MONEY_EDITS = [
  (d, r, tag) => { const l = money(d); d.ledger = L.addTransaction(l, draft(l, r, tag)).ledger; },
  (d, r, tag) => {
    const l = money(d);
    if (!l.transactions.length) return;
    const patch = r(2) ? { note: tag } : { categoryId: draft(l, r, tag).categoryId, accountId: r.pick(l.accounts).id, amountMinor: -1000 - r(900) };
    d.ledger = L.updateTransaction(l, r.pick(l.transactions).id, patch).ledger;
  },
  (d, r) => { const l = money(d); if (l.transactions.length) d.ledger = L.removeTransaction(l, r.pick(l.transactions).id).ledger; },
  (d, r, tag) => { const l = money(d); l.categories.push({ ...l.categories.find(isSpend), id: `c-${tag}`, name: tag, defaultSlug: "" }); d.ledger = l; },
  (d, r, tag) => { const l = money(d); r.pick(l.categories).name = tag; d.ledger = l; },
  (d, r) => {
    const l = money(d);
    for (let i = 0; i < 8; i += 1) { const next = L.deleteCategory(l, r.pick(l.categories).id); if (next) { d.ledger = next; return; } }
  },
  (d, r, tag) => { const l = money(d); l.accounts.push({ id: `a-${tag}`, name: tag }); d.ledger = L.normalize(l); },
  (d, r) => {
    const l = money(d);
    const free = l.accounts.filter(account => !l.transactions.some(item => item.accountId === account.id));
    if (free.length && l.accounts.length > 1) { const id = r.pick(free).id; l.accounts = l.accounts.filter(item => item.id !== id); d.ledger = l; }
  },
  (d, r) => { const l = money(d); l.settings.monthlyBudgetMinor = 100 + r(900); d.ledger = l; },
  (d, r) => { const l = money(d); l.meta.bankStatementClosing = { ...l.meta.bankStatementClosing, a: { closingBalanceMinor: r(900), asOfDate: r.pick(DAYS) } }; d.ledger = l; },
];

// The long-range page: every write stores the whole plan, repaired and stamped (ui/views/LongRange.jsx).
const plan = d => repairPlanning(d.planning);
const stored = (d, r, next) => { d.planning = { ...next, updatedAt: 2 + r(1e6) }; };
const event = type => ({ type, date: DAYS[0], detail: "" });
const PLAN_EDITS = [
  (d, r, tag) => {
    const old = plan(d), cur = r(2) ? r.pick(old.phases.filter(p => p.status !== "closed")) : undefined;
    const data = { ...(cur || {}), id: cur?.id || `p-${tag}`, name: tag, focus: "", startDate: DAYS[0], endDate: DAYS[2], status: "active", events: [...(cur?.events || []), event(cur ? "edited" : "created")] };
    stored(d, r, { ...old, phases: [...old.phases.filter(p => p.id !== data.id), data], currentPhaseId: r(2) ? data.id : old.currentPhaseId === data.id ? "" : old.currentPhaseId });
  },
  (d, r) => {
    const old = plan(d), cur = r.pick(old.phases.filter(p => p.status !== "closed"));
    if (cur) stored(d, r, { ...old, phases: old.phases.map(p => (p === cur ? { ...cur, status: "closed", events: [...cur.events, event("closed")] } : p)), currentPhaseId: old.currentPhaseId === cur.id ? "" : old.currentPhaseId });
  },
  (d, r) => {
    const old = plan(d), cur = r.pick(old.phases.filter(p => p.status !== "closed"));
    if (cur) stored(d, r, { ...old, currentPhaseId: cur.id, phases: old.phases.map(p => (p === cur ? { ...p, events: [...p.events, event("pinned")] } : p)) });
  },
  (d, r, tag) => stored(d, r, { ...plan(d), note: tag }),
];

// Each edit is safe on any record; `tag` keeps what two writers add apart.
const EDITS = [
  (d, r, tag) => d.habits.splice(r(d.habits.length + 1), 0, habit(`h-${tag}`)),
  (d, r) => { const h = r.pick(d.habits); if (h) removeHabit(d, h.id); },
  d => d.habits.reverse(),
  (d, r, tag) => { const h = r.pick(d.habits); if (h) h.name = tag; },
  (d, r) => { const h = r.pick(d.habits); if (h) writeVersion(h, versionFromDraft({ trackingMode: "measured", target: 2 + r(50), unit: "min", frequency: "daily", effectiveDate: r.pick(DAYS) })); },
  (d, r) => {
    const day = r.pick(DAYS), log = (d.logs ||= {})[day] || { completed: [], mood: "", moodReason: "", note: "" }, id = `h-${r(3)}`;
    d.logs[day] = { ...log, completed: log.completed?.includes(id) ? log.completed.filter(x => x !== id) : [...(log.completed || []), id] };
  },
  (d, r, tag) => { const day = r.pick(DAYS); (d.logs ||= {})[day] = { completed: [], ...d.logs[day], [r.pick(["mood", "note"])]: tag }; },
  (d, r) => { delete d.logs?.[r.pick(DAYS)]; },
  (d, r, tag) => { d.reviews[r.pick(["2026-01", "2026-02"])] = tag; },
  (d, r, tag) => { d.weeklyOutputs[r.pick(["w-1", "w-2"])] = tag; },
  (d, r, tag) => { (d.weeklyReviews ||= {})[r.pick(["w-1", "w-2"])] = { score: r(5), text: tag, savedAt: r(9) }; },
  (d, r, tag) => { const day = r.pick(DAYS); d.dailyGoals[day] = [...(d.dailyGoals[day] || []), tag]; },
  (d, r) => { delete d.dailyGoals[r.pick(DAYS)]; },
  (d, r, tag) => { d.weeklyGoals.w = [...(d.weeklyGoals.w || []), { id: `g-${tag}`, text: tag, done: false }]; },
  (d, r) => { const goal = r.pick(d.weeklyGoals.w || []); if (goal) d.weeklyGoals.w = d.weeklyGoals.w.map(g => (g === goal ? { ...g, done: !g.done } : g)); },
  (d, r) => { if (d.weeklyGoals.w) d.weeklyGoals.w = d.weeklyGoals.w.slice(1); },
  (d, r, tag) => { d.longTermGoals = [...d.longTermGoals, { id: `l-${tag}`, name: tag, steps: [], events: [] }]; },
  (d, r, tag) => { const goal = r.pick(d.longTermGoals); if (goal) d.longTermGoals = [...d.longTermGoals.filter(g => g !== goal), { ...goal, name: tag }]; },
  (d, r, tag) => { d.focusSessions = [...d.focusSessions, { id: `f-${tag}`, date: DAYS[0], label: tag }]; },
  (d, r) => { d.focusSettings = { ...d.focusSettings, ...r.pick([{ preset: "classic", focusMinutes: 25, breakMinutes: 5 }, { preset: "deep", focusMinutes: 50, breakMinutes: 10 }, { preset: "custom", focusMinutes: 40, breakMinutes: 8 }]) }; },
  (d, r, tag) => { d.quoteSettings = { mode: r.pick(["auto", "custom"]), items: [...(d.quoteSettings?.items || []).slice(r(2)), { text: tag, source: "" }] }; },
  (d, r, tag) => { d.profile = { name: tag, avatar: "", frame: "plain", updatedAt: r(9) }; },
  (d, r, tag) => { d.prefs = { "life-ledger-theme": r.pick(["light", "dark"]), "life-ledger-nav-order": tag }; },
  (d, r, tag) => { d.wallMedia = { ...(d.wallMedia || {}), one: [...(d.wallMedia?.one || []), { id: `m-${tag}`, name: tag }] }; },
  (d, r) => { if (d.wallMedia?.one) d.wallMedia = { ...d.wallMedia, one: d.wallMedia.one.slice(1) }; },
  (d, r, tag) => { insights.importInto(d, { format: "life-ledger-insights", version: 1, week: r.pick(["2026-W01", "2026-W02"]), items: [{ id: tag, title: tag }] }, 1 + r(99)); },
  (d, r) => { const id = `i-${r(3)}`; (r(2) ? insights.keep : insights.remove)(d, id, 1 + r(99)); },
  (d, r) => { d.health = { ...d.health, sleep: { ...d.health?.sleep, [r.pick(DAYS)]: { asleep: r(500), bed: "23:00", source: "s" } } }; },
  (d, r) => { d.health = { ...d.health, steps: { ...d.health?.steps, [r.pick(DAYS)]: r(9000) }, lastImport: { nights: r(9), from: DAYS[0], to: DAYS[1] } }; },
  d => { d.meta = { ...d.meta, updatedAt: d.meta.updatedAt + 1 }; },
  ...[...MONEY_EDITS, ...MONEY_EDITS], ...PLAN_EDITS, ...PLAN_EDITS,
];
const edit = (data, r, tag) => { for (let i = 1 + r(3); i > 0; i -= 1) EDITS[r(EDITS.length)](data, r, `${tag}-${i}`); };

// The rule written a second, naive way. A unit is one record (an object in a list, a keyed record, a settings
// group), else one plain value; each ends as it was before the change, or, when written since, as it is now.
const ONE = /^\/(focusSettings|quoteSettings|profile|prefs|weeklyReviews\/[^/]+|insights\/(weeks|marks)\/[^/]+|health\/sleep\/[^/]+|ledger\/meta\/(bankImportByAccount|bankStatementClosing)\/[^/]+)$/;
function units(data) {
  const out = new Map();
  const walk = (value, path) => {
    if (value === null || typeof value !== "object" || ONE.test(path)) return out.set(path, value);
    const seen = new Map();
    for (const [key, child] of Object.entries(value)) {
      if (!Array.isArray(value)) { walk(child, `${path}/${key}`); continue; }
      const id = child?.id ?? JSON.stringify(child);
      seen.set(id, (seen.get(id) || 0) + 1);
      out.set(`${path}/${id}#${seen.get(id)}`, child);
    }
  };
  walk(data, "");
  return out;
}

function check(before, after, current, result, seed) {
  const [b, a, c, r] = [before, after, current, result].map(units);
  const ledgerWritten = !isDeepStrictEqual(after.ledger, current.ledger);
  const where = () => `seed ${seed}\n${JSON.stringify({ before, after, current, result })}`;
  // Deleted since: a day or a goal list that the other writer removed stays removed.
  const gone = path => ["logs", "dailyGoals"].some(map => path.startsWith(`/${map}/`) && after[map]?.[path.split("/")[2]] && !current[map]?.[path.split("/")[2]]);
  const entries = result.ledger?.transactions || [];
  const used = new Set(entries.flatMap(item => [item.categoryId, item.accountId]));
  for (const item of result.ledger?.categories || []) if (used.has(item.id)) used.add(item.parentId);
  for (const path of new Set([...b.keys(), ...a.keys(), ...c.keys(), ...r.keys()])) {
    const [was, mine, now, got] = [b, a, c, r].map(x => x.get(path));
    const name = /^\/ledger\/(categories|accounts)\//.test(path);
    const added = name && was === undefined && ledgerWritten;
    let want = !isDeepStrictEqual(mine, now) || gone(path) ? now : added ? mine : was;
    // Put back because an entry names it.
    if (name && want === undefined && was && used.has(was.id)) want = was;
    // The plan is repaired: no current phase that is closed or missing.
    // …and a plan always has a note.
    if (path === "/planning/note" && got === "" && want === undefined) continue;
    if (path === "/planning/currentPhaseId" && got === "" && !result.planning.phases.some(p => p.id === want && p.status !== "closed")) continue;
    // The message is built only on failure: it serialises the whole record.
    if (!isDeepStrictEqual(got, want)) assert.deepEqual(got, want, `${path} ${where()}`);
  }
  if (result.planning && !validPlanning(result.planning)) assert.fail(`plan ${where()}`);
  const read = exportable(result);
  if (read.habits.length !== result.habits.length || read.planning?.phases.length !== result.planning?.phases.length) assert.fail(`read back ${where()}`);
  for (const ledger of [result.ledger, read.ledger]) {
    const ids = list => new Set((list || []).map(item => item.id));
    const [categories, accounts] = [ids(ledger?.categories), ids(ledger?.accounts)];
    if (!(ledger?.transactions || []).every(item => categories.has(item.categoryId) && accounts.has(item.accountId))) assert.fail(`dangling ${where()}`);
  }
}

test("500 random change pairs over the whole record follow the rule and stay importable", () => {
  for (let seed = 1; seed <= 500; seed += 1) {
    const r = random(seed);
    const before = emptyRecord();
    for (let i = r(20); i > 0; i -= 1) EDITS[r(EDITS.length)](before, r, `b-${i}`);
    // Records written by older versions can lack a whole map.
    for (const map of ["logs", "weeklyReviews"]) if (!Object.keys(before[map] || {}).length && r(2)) delete before[map];
    const after = clone(before);
    edit(after, r, "mine");
    const current = clone(after);
    edit(current, r, "other");
    check(before, after, current, revert(clone(before), clone(after), clone(current)), seed);
  }
});
