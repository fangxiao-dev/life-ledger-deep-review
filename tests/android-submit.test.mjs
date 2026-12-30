// revert(): taking back one change while keeping what was written after it (contract commit-entry, R29).
import test from "node:test";
import assert from "node:assert/strict";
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

for (const [name, start] of [["no ledger", undefined], ["an empty ledger", globalThis.LifeLedgerLedger.emptyLedger()]]) {
  test(`starting from ${name}, an entry added since keeps its category and its group`, () => {
    const L = globalThis.LifeLedgerLedger;
    const before = start ? { ledger: start } : {};
    const entry = (ledger, id) => {
      const category = ledger.categories.find(item => item.kind === "expense" && !item.isGroup && item.parentId);
      ledger.transactions.push(tx(id, { accountId: ledger.accounts[0].id, categoryId: category.id, date: "2026-12-30" }));
    };
    const { ledger } = back(before, d => { d.ledger = L.normalize(d.ledger, { lang: "zh" }); entry(d.ledger, "t-1"); }, d => entry(d.ledger, "t-2"));
    assert.deepEqual(ledger.transactions.map(item => item.id), ["t-2"]);
    const category = ledger.categories.find(item => item.id === ledger.transactions[0].categoryId);
    assert.ok(category && ledger.categories.some(item => item.id === category.parentId));
  });
}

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
const MONEY_FIELDS = ["amountMinor", "currency"];
const habit = id => ({ id, name: `习惯 ${id}`, active: true, versions: [version(DAYS[0], 1)] });
const entry = (id, r) => tx(id, { accountId: "acc", categoryId: "cat", date: r.pick(DAYS), amountMinor: -1 - r(500) });
const emptyRecord = () => ({ habits: [], logs: {}, weeklyReviews: {}, dailyGoals: {} });
const ledgerOf = data => (data.ledger ||= { categories: [{ id: "cat", kind: "expense" }], accounts: [{ id: "acc" }], transactions: [] });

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
  (d, r, tag) => { ledgerOf(d).transactions.push(entry(`t-${tag}`, r)); },
  (d, r) => { const t = r.pick(d.ledger?.transactions || []); if (t) t.amountMinor = -1000 - r(500); },
  (d, r) => { const t = r.pick(d.ledger?.transactions || []); if (t) Object.assign(t, { amountMinor: -2000 - r(500), currency: "CNY" }); },
  (d, r, tag) => { const t = r.pick(d.ledger?.transactions || []); if (t) t.note = tag; },
  (d, r) => { d.ledger?.transactions.splice(r(d.ledger.transactions.length), 1); },
  (d, r, tag) => { d.quoteSettings = { mode: "custom", items: [...(d.quoteSettings?.items || []), { text: tag, source: "" }] }; },
  (d, r) => { d.quoteSettings?.items.splice(r(d.quoteSettings.items.length), 1); },
];
const edit = (data, r, tag) => { for (let i = 1 + r(3); i > 0; i -= 1) EDITS[r(EDITS.length)](data, r, `${tag}-${i}`); };

// The record as facts (path → leaf), plus the paths that are one record each (list items and keyed records).
function facts(data) {
  const leaves = new Map(), records = new Set();
  const walk = (value, path, parent) => {
    if (value === null || typeof value !== "object") return leaves.set(path, value);
    const seen = new Map();
    for (const [key, child] of Object.entries(value)) {
      let name = key;
      if (Array.isArray(value)) {
        name = (child && (child.id ?? child.effectiveDate)) ?? JSON.stringify(child);
        seen.set(name, (seen.get(name) || 0) + 1);
        name = `${name}#${seen.get(name)}`;
      }
      const at = `${path}/${name}`;
      if (child && typeof child === "object" && (Array.isArray(value) || parent === "logs" || parent === "weeklyReviews")) records.add(at);
      walk(child, at, key);
    }
  };
  walk(data, "", "");
  return { leaves, records };
}

function check(before, after, current, result, seed) {
  const [b, a, c, r] = [before, after, current, result].map(facts);
  const under = (set, path) => [...set].filter(record => path.startsWith(`${record}/`));
  // Days are records when deleted, but are taken back field by field.
  const whole = record => !/^\/logs\/[^/]+$/.test(record);
  for (const path of new Set([b, a, c, r].flatMap(x => [...x.leaves.keys()]))) {
    const fail = why => assert.fail(`seed ${seed}, ${path}: ${why}\n${JSON.stringify({ before, after, current, result })}`);
    const [was, mine, now, got] = [b, a, c, r].map(x => x.leaves.get(path));
    const around = under(new Set([...a.records, ...b.records]), path);
    // A record the other writer deleted is gone.
    if (around.some(record => a.records.has(record) && !c.records.has(record))) {
      if (got !== undefined) fail("a record deleted meanwhile is back");
      continue;
    }
    // A record created by the change and edited since is kept as the other writer left it.
    const kept = around.some(record => whole(record) && !b.records.has(record) && c.records.has(record)
      && [...new Set([...a.leaves.keys(), ...c.leaves.keys()])].some(leaf => leaf.startsWith(`${record}/`) && a.leaves.get(leaf) !== c.leaves.get(leaf)));
    const tx = path.match(/^(.*\/transactions\/[^/]+)\/(amountMinor|currency)$/)?.[1];
    const money = tx && MONEY_FIELDS.some(field => a.leaves.get(`${tx}/${field}`) !== c.leaves.get(`${tx}/${field}`));
    if (kept || money || mine !== now) {
      if (got !== now) fail("the later write is lost");
    } else if (got !== was) {
      // Categories stay while an entry uses them.
      const used = path.startsWith("/ledger/categories/") && result.ledger.transactions.length;
      if (!used) fail(was === undefined ? "data of the change is left" : "data from before is lost");
    }
  }
  const backup = createBackup("all", { state: clone(result), storage: { getItem: () => null }, suffix: "" });
  const read = importedPayload(JSON.parse(JSON.stringify(backup))).data;
  assert.equal(read.habits.length, result.habits.length, `seed ${seed}: backup`);
  const categories = new Set((read.ledger?.categories || []).map(item => item.id));
  assert.ok((read.ledger?.transactions || []).every(item => categories.has(item.categoryId)), `seed ${seed}: dangling category`);
}

test("500 random change pairs keep what was there, drop only the change, and stay importable", () => {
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
