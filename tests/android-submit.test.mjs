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
    { planning: { phases: [], note: "条目" } });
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

// Random runs: before, one change, one change made meanwhile. Fixed seed, so a failure repeats.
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
const entry = (id, r, ledger) => tx(id, { accountId: r.pick(ledger.accounts).id, categoryId: r.pick(ledger.categories).id, date: r.pick(DAYS), amountMinor: -1 - r(500) });
const emptyRecord = () => ({ habits: [], logs: {}, weeklyReviews: {}, dailyGoals: {} });
const ledgerOf = data => (data.ledger ||= { categories: [{ id: "cat", kind: "expense" }], accounts: [{ id: "acc", name: "账户" }], transactions: [] });

// Each edit is safe on any record; `tag` keeps what two writers add apart.
const EDITS = [
  (d, r, tag) => d.habits.splice(r(d.habits.length + 1), 0, habit(`h-${tag}`)),
  (d, r) => d.habits.splice(r(d.habits.length), 1),
  d => d.habits.reverse(),
  (d, r, tag) => { const h = r.pick(d.habits); if (h) h.name = `改 ${tag}`; },
  (d, r) => {
    const h = r.pick(d.habits);
    const next = version(r.pick(DAYS), 2 + r(50));
    if (h) h.versions = [...h.versions.filter(v => v.effectiveDate !== next.effectiveDate), next];
  },
  (d, r) => {
    const log = ((d.logs ||= {})[r.pick(DAYS)] ||= { completed: [], mood: "", note: "" });
    const id = `h-${r(3)}`;
    log.completed ||= [];
    log.completed = log.completed.includes(id) ? log.completed.filter(x => x !== id) : [...log.completed, id];
  },
  (d, r, tag) => { ((d.logs ||= {})[r.pick(DAYS)] ||= { completed: [], mood: "", note: "" })[r.pick(["mood", "note"])] = tag; },
  (d, r) => { delete d.logs?.[r.pick(DAYS)]; },
  (d, r, tag) => { const day = r.pick(DAYS); d.dailyGoals[day] = [...(d.dailyGoals[day] || []), `条目 ${tag}`]; },
  (d, r) => { delete d.dailyGoals[r.pick(DAYS)]; },
  (d, r, tag) => { (d.weeklyReviews ||= {})[r.pick(["w-1", "w-2"])] = { score: r(5), text: tag, savedAt: r(9) }; },
  (d, r) => { const review = d.weeklyReviews?.[r.pick(["w-1", "w-2"])]; if (review) review.score = 10 + r(9); },
  (d, r, tag) => { const ledger = ledgerOf(d); ledger.transactions.push(entry(`t-${tag}`, r, ledger)); },
  (d, r, tag) => { ledgerOf(d).categories.push({ id: `c-${tag}`, kind: "expense" }); },
  (d, r, tag) => { ledgerOf(d).accounts.push({ id: `a-${tag}`, name: "账户" }); },
  (d, r, tag) => { const c = r.pick(d.ledger?.categories || []); if (c) c.name = tag; },
  (d, r) => { const t = r.pick(d.ledger?.transactions || []); if (t) t.amountMinor = -1000 - r(500); },
  (d, r) => { const t = r.pick(d.ledger?.transactions || []); if (t) Object.assign(t, { amountMinor: -2000 - r(500), currency: "CNY" }); },
  (d, r, tag) => { const t = r.pick(d.ledger?.transactions || []); if (t) t.note = tag; },
  (d, r) => { d.ledger?.transactions.splice(r(d.ledger.transactions.length), 1); },
  (d, r, tag) => { d.quoteSettings = { mode: "custom", items: [...(d.quoteSettings?.items || []), { text: tag, source: "" }] }; },
  (d, r) => { d.quoteSettings?.items.splice(r(d.quoteSettings.items.length), 1); },
];
const edit = (data, r, tag) => { for (let i = 1 + r(3); i > 0; i -= 1) EDITS[r(EDITS.length)](data, r, `${tag}-${i}`); };

// The rule written a second, naive way. A unit is one record (an object in a list, a weekly review), else one plain
// value; each must end as it was before the change, or, when written since, as it is now.
function units(data) {
  const out = new Map();
  const walk = (value, path) => {
    if (value === null || typeof value !== "object") return out.set(path, value);
    const seen = new Map();
    for (const [key, child] of Object.entries(value)) {
      if (!Array.isArray(value)) { if (path === "/weeklyReviews") out.set(`${path}/${key}`, child); else walk(child, `${path}/${key}`); continue; }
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
  // Deleted since: a day or a list that the other writer removed stays removed.
  const gone = path => [["logs"], ["dailyGoals"]].some(([map]) => path.startsWith(`/${map}/`) && after[map]?.[path.split("/")[2]] && !current[map]?.[path.split("/")[2]]);
  for (const path of new Set([...b.keys(), ...a.keys(), ...c.keys(), ...r.keys()])) {
    const [was, mine, now, got] = [b, a, c, r].map(x => x.get(path));
    const added = /^\/ledger\/(categories|accounts)\//.test(path) && was === undefined && ledgerWritten;
    const want = !isDeepStrictEqual(mine, now) || gone(path) ? now : added ? mine : was;
    assert.deepEqual(got, want, `seed ${seed}, ${path}\n${JSON.stringify({ before, after, current, result })}`);
  }
  const backup = createBackup("all", { state: clone(result), storage: { getItem: () => null }, suffix: "" });
  const read = importedPayload(JSON.parse(JSON.stringify(backup))).data;
  assert.equal(read.habits.length, result.habits.length, `seed ${seed}: backup`);
  const ids = list => new Set((list || []).map(item => item.id));
  const [categories, accounts] = [ids(read.ledger?.categories), ids(read.ledger?.accounts)];
  assert.ok((read.ledger?.transactions || []).every(item => categories.has(item.categoryId) && accounts.has(item.accountId)), `seed ${seed}: dangling`);
}

test("500 random change pairs follow the record rule and stay importable", () => {
  for (let seed = 1; seed <= 500; seed += 1) {
    const r = random(seed);
    const before = emptyRecord();
    for (let i = r(12); i > 0; i -= 1) EDITS[r(EDITS.length)](before, r, `b-${i}`);
    // Records written by older versions can lack a whole map.
    for (const map of ["logs", "weeklyReviews"]) if (!Object.keys(before[map] || {}).length && r(2)) delete before[map];
    const after = clone(before);
    edit(after, r, "mine");
    const current = clone(after);
    edit(current, r, "other");
    check(before, after, current, revert(clone(before), clone(after), clone(current)), seed);
  }
});
