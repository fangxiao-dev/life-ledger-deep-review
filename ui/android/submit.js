// The one commit entry of the Android screens (contract commit-entry): run a change, wait until it is really on
// disk, and take back just that change when it is not. Nothing else in ui/android saves records.

import { repairPlanning } from "../../core/planning.js";

// Limit: a write that never reports leaves this and every later submit waiting; no timeout, because calling it
// failed could take back a write that lands afterwards.
const running = new Map();
let queue = Promise.resolve();

export function submit(key, change) {
  if (!running.has(key)) {
    const result = queue.then(() => commit(change)).finally(() => running.delete(key));
    queue = result;
    running.set(key, result);
  }
  return running.get(key);
}

// Never rejects: the queue behind it must go on.
async function commit(change) {
  try {
    const { store, config } = globalThis.LifeLedgerCore;
    const before = config.cloneData(store.getState());
    const existed = store.stateStorage.getItem(config.STORAGE_KEY) != null;
    let after;
    try {
      change(store.getState());
      after = config.cloneData(store.getState());
    } catch (error) {
      // Nothing is saved yet, so the whole copy taken a moment ago drops whatever change() left half done.
      store.replaceState(before);
      globalThis.LifeLedgerLedger?.invalidateReadCache();
      store.notify();
      return { ok: false, error };
    }
    const writing = write(store);
    // save() has run by now. Only the times it wrote join `after`, to be taken back with the change: whatever a
    // subscriber put into the records during save() is not part of it. Such a write loses its time, not its content.
    const { times } = store.getState();
    if (times) after.times = config.cloneData(times);
    const error = await writing;
    if (!error) return { ok: true };
    const untouched = same({ ...store.getState(), meta: null }, { ...after, meta: null }); // save() stamps meta
    store.replaceState(revert(before, after, store.getState()));
    // A first record: none is left behind. Saved as usual, the blank one would make a new install look used.
    if (!existed && untouched) {
      await store.discardRecord();
      store.notify();
      return { ok: false, error };
    }
    // Saved again so the value the failed write left queued is replaced by the reverted one.
    // Limit: if a save made elsewhere failed after ours reached the disk and this one fails too, the disk keeps the
    // change although the answer is "not ok"; the next save that succeeds corrects it.
    await write(store);
    return { ok: false, error };
  } catch (error) {
    return { ok: false, error };
  }
}

// The error, or null once the record is on disk. localStorage fails inside save() and flushes null.
async function write(store) {
  try {
    const saved = store.save();
    return await store.stateStorage.flush?.() || (saved ? null : new Error("save-failed"));
  } catch (error) {
    return error;
  }
}

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const keysOf = (...objects) => new Set(objects.flatMap(object => Object.keys(object || {})));

// Key order does not count: the money pages rebuild the ledger on every read.
function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, i) => same(value, b[i]));
  return isObject(a) && isObject(b) && [...keysOf(a, b)].every(key => same(a[key], b[key]));
}

// A record is one thing and is never cut in half: an object in a list, or an entry of these maps, whose fields
// depend on each other. logs.<day> is not one: its fields are written separately and each reader fills gaps.
const RECORD_MAPS = new Set([
  "weeklyReviews", // score and savedAt describe that text
  "insights/weeks", // importedAt stamps exactly these items
  "insights/marks", // sync picks a whole mark by its updatedAt (core/insights.js merge)
  "health/sleep", // the minutes, times and source of one night are computed together
  "ledger/meta/bankImportByAccount", // the column mapping belongs to the preset
  "ledger/meta/bankStatementClosing", // a balance is only true as of its date
]);
// Top-level objects the screens write as a whole, so they are one record each.
const WHOLE_RECORDS = new Set([
  "focusSettings", // the timer dialog saves preset, lengths and switches together (ui/views/Focus.jsx)
  "quoteSettings", // mode and list are saved together (saveQuoteSettings)
  "profile", // name, photo and frame are saved together (saveDeviceProfile)
  "prefs", // one snapshot of this device's shared choices (core/device-prefs.js)
]);
const isRecordAt = path => WHOLE_RECORDS.has(path.join("/")) || RECORD_MAPS.has(path.slice(0, -1).join("/"));

// What `current` becomes when the change from `before` to `after` is taken back. A record nobody wrote since goes
// back to `before`; a record written since stays as it is now. Everything else is followed field by field.
// Not mergeSyncValue (core/sync.js): a sync merge brings a record deleted later back to life, and replaces
// lists without ids as a whole.
export function revert(before, after, current) {
  let out = merge(keepLedgerNames(before, after, current), after, current, []);
  // Two valid plans can add up to an invalid one (the current phase closed meanwhile), which no backup accepts.
  if (out?.planning && !same(out.planning, before?.planning)) out = { ...out, planning: repairPlanning(out.planning) };
  if (out?.ledger) out = { ...out, ledger: withUsedNames(out.ledger, before?.ledger) };
  return out;
}

// An entry, recurring item or budget put back may name a category or account deleted meanwhile: that one, and its group, comes back too.
function withUsedNames(ledger, before) {
  const out = { ...ledger };
  for (const [name, field] of [["categories", "categoryId"], ["accounts", "accountId"]]) {
    const old = new Map((before?.[name] || []).map(item => [item.id, item]));
    const have = new Set((out[name] || []).map(item => item.id));
    const used = [out.transactions, out.recurring, out.budgets].flatMap(list => list || []).map(entry => entry[field]);
    for (const id of used) { // grows: a category brings its parent group
      if (have.has(id) || !old.has(id)) continue;
      have.add(id);
      out[name] = [...(out[name] || []), old.get(id)];
      used.push(old.get(id).parentId);
    }
  }
  return out;
}

// Once others wrote to the ledger, the categories and accounts this change added may be in use: they count as
// having been there before.
function keepLedgerNames(before, after, current) {
  if (!after?.ledger || same(current?.ledger, after.ledger)) return before;
  const ledger = { ...before.ledger };
  for (const name of ["categories", "accounts"]) {
    const had = new Set((ledger[name] || []).map(item => item.id));
    const added = (after.ledger[name] || []).filter(item => !had.has(item.id));
    if (added.length) ledger[name] = [...(ledger[name] || []), ...added];
  }
  return { ...before, ledger };
}

function merge(before, after, current, path, record = isRecordAt(path)) {
  if (same(current, after)) return before;
  if (record || same(before, after)) return current;
  const list = Array.isArray(current);
  const fits = value => value === undefined || (list ? Array.isArray(value) : isObject(value));
  if (!(list || isObject(current)) || !fits(before) || !fits(after)) return current;
  // A side that lacks the container counts as empty: what was deleted comes back next to what was written since.
  const out = list ? revertList(before || [], after || [], current, path) : revertObject(before, after || {}, current, path);
  return before === undefined && !Object.keys(out).length ? undefined : out;
}

function revertObject(before, after, current, path) {
  const out = {};
  // In a container created here, the containers inside stay (empty) once others wrote next to them.
  const empty = (value, key) => (isRecordAt([...path, key]) ? undefined : Array.isArray(value) ? [] : isObject(value) ? {} : undefined);
  for (const key of keysOf(before, after, current)) {
    const value = merge(before ? before[key] : empty(after[key], key), after[key], current[key], [...path, key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

// Items are matched by id, else by start date (habit versions), else by their whole content, counting repeats.
// shortcut: an item without id or date that was edited here and edited again since comes back next to the later
// text; give such items an id if that ever matters.
// Budgets and fixed income are unique by a business key, but matched here by id or whole content: rewriting one
// without its old id leaves two, so a budget screen has to submit with the old id.
function keyed(list) {
  const seen = new Map();
  return new Map(list.map(value => {
    const own = isObject(value) ? value.id ?? value.effectiveDate : undefined;
    const name = own === undefined ? `v:${JSON.stringify(value)}` : `k:${own}`;
    seen.set(name, (seen.get(name) || 0) + 1);
    return [`${name}#${seen.get(name)}`, value];
  }));
}

function revertList(before, after, current, path) {
  const [b, a, c] = [before, after, current].map(keyed);
  const order = (list, other) => JSON.stringify([...list.keys()].filter(key => other.has(key)));
  // The old order returns only if this change reordered and nobody reordered since.
  const restore = order(b, a) !== order(a, b) && order(a, c) === order(c, a);
  const [spine, extra] = restore ? [b, c] : [c, b];
  const keys = [...spine.keys()];
  let at = 0;
  for (const key of extra.keys()) {
    const found = keys.indexOf(key);
    if (found >= 0) at = Math.max(at, found + 1);
    else keys.splice(at++, 0, key);
  }
  return keys.map(key => merge(b.get(key), a.get(key), c.get(key), path, true)).filter(value => value !== undefined);
}
