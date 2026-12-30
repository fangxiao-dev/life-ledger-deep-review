// The one commit entry of the Android screens (contract commit-entry): run a change, wait until it is really on
// disk, and take back just that change when it is not. Nothing else in ui/android saves records.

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
    const error = await write(store);
    if (!error) return { ok: true };
    store.replaceState(revert(before, after, store.getState()));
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

// Same list as SYNC_MONEY_FIELDS in core/sync.js: amount, currency and rate of one entry are one value.
const MONEY = ["amountMinor", "currency", "originalAmountMinor", "originalCurrency", "fxRate", "fxSource", "fxDate"];
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const keysOf = (...objects) => new Set(objects.flatMap(object => Object.keys(object || {})));

// Key order does not count: the money pages rebuild the ledger on every read.
function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, i) => same(value, b[i]));
  return isObject(a) && isObject(b) && [...keysOf(a, b)].every(key => same(a[key], b[key]));
}

const isContainer = value => isObject(value) && value.id == null;
// Records under a key, without an id, whose fields depend on each other: like a list item, never cut in half.
// logs.<day> is not one: mood, reason, check-ins and note are written separately and each reader fills gaps.
const RECORD_MAPS = new Set([
  "weeklyReviews", // score and savedAt describe that text
  "insights/weeks", // importedAt stamps exactly these items
  "insights/marks", // sync picks a whole mark by its updatedAt (core/insights.js merge)
  "health/sleep", // the minutes, times and source of one night are computed together
  "ledger/meta/bankImportByAccount", // the column mapping belongs to the preset
  "ledger/meta/bankStatementClosing", // a balance is only true as of its date
]);

// What `current` becomes when the change from `before` to `after` is taken back; anything written later wins.
// Not mergeSyncValue (core/sync.js): a sync merge brings a record deleted later back to life, and replaces
// lists without ids as a whole.
export function revert(before, after, current) {
  const out = merge(before, after, current, []);
  keepUsedCategories(out?.ledger, current?.ledger);
  return out;
}

// `record`: the value is one thing (a list item or a keyed record), not a place that holds things.
function merge(before, after, current, path, record = RECORD_MAPS.has(path.slice(0, -1).join("/"))) {
  if (same(current, after)) return before;
  if (same(before, after)) return current;
  const made = before === undefined; // this change created it
  // A record created here and edited since stays whole.
  if (made && isObject(current) && (record || current.id != null)) return current;
  // Deleted here and written again since: what was there before is merged back in.
  if (after === undefined) {
    if (Array.isArray(before) && Array.isArray(current)) after = [];
    else if (isContainer(before) && isContainer(current)) after = {};
  }
  if (Array.isArray(after) && Array.isArray(current) && (made || Array.isArray(before))) {
    const list = revertList(before || [], after, current, path);
    return made && !list.length ? undefined : list;
  }
  if (isObject(after) && isObject(current) && (made || isObject(before))) {
    const out = revertObject(before, after, current, path);
    return made && !Object.keys(out).length ? undefined : out;
  }
  return current;
}

// A ledger created by the change takes its categories with it; entries added since must keep theirs.
function keepUsedCategories(ledger, current) {
  if (!ledger?.transactions) return;
  const all = new Map((current?.categories || []).map(category => [category.id, category]));
  const have = new Set((ledger.categories || []).map(category => category.id));
  const used = ledger.transactions.map(entry => entry.categoryId);
  for (const id of used) { // grows: a category brings its parent group
    if (have.has(id) || !all.has(id)) continue;
    have.add(id);
    (ledger.categories ||= []).push(all.get(id));
    used.push(all.get(id).parentId);
  }
}

function revertObject(before, after, current, path) {
  const out = {};
  // In a container created here, the containers inside stay (empty) once others wrote next to them.
  const records = RECORD_MAPS.has(path.join("/"));
  const blank = value => (records ? undefined : Array.isArray(value) ? [] : isContainer(value) ? {} : undefined);
  for (const key of keysOf(before, after, current)) {
    const value = merge(before ? before[key] : blank(after[key]), after[key], current[key], [...path, key]);
    if (value !== undefined) out[key] = value;
  }
  if (before && MONEY.some(key => !same(before[key], after[key])) && MONEY.some(key => !same(current[key], after[key]))) {
    for (const key of MONEY) {
      if (current[key] === undefined) delete out[key];
      else out[key] = current[key];
    }
  }
  return out;
}

// Items are matched by id, else by start date (habit versions), else by their whole content, counting repeats.
// shortcut: an item without id or date that was edited here and edited again since comes back next to the later
// text; give such items an id if that ever matters.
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
