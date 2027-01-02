// From the money form to a ledger entry: what the old entry sheet does on save (ui/views/MoneySheets.jsx), for the
// Android form. Building is pure, with core/ functions only (global LifeLedgerLedger); writing goes through the submit function
// the caller passes in (contract commit-entry).
import { evaluateExpression } from "../../../core/money-expression.js";
const tidyData = (part, change) => change(); // trial only: #155 brings the real one

const core = () => globalThis.LifeLedgerLedger;
const UNSORTED = "fallback: no matching category rule";

// normalize() makes the default categories a ledger lacks, under new ids each time. The id first given is kept by slug
// and used again, so that what the form shows is what gets written. Nothing else is remembered: what is stored is
// always the ledger's own.
const madeIds = new Map();

/** The ledger normalized, its missing default categories (groups too) under the same ids every time. */
export function completeLedger(ledger, lang) {
  const next = core().normalize(ledger || core().emptyLedger(), { lang });
  const stored = new Set((ledger?.categories || []).map(category => category.id));
  const ids = new Map(); // made just now -> kept
  for (const { id, defaultSlug } of next.categories) {
    if (stored.has(id) || !defaultSlug) continue;
    if (!madeIds.has(defaultSlug) || stored.has(madeIds.get(defaultSlug))) madeIds.set(defaultSlug, id);
    ids.set(id, madeIds.get(defaultSlug));
  }
  if (!ids.size) return next;
  const kept = id => ids.get(id) || id;
  next.categories = next.categories.map(category => ({ ...category, id: kept(category.id), parentId: kept(category.parentId) }));
  next.settings.fixedCategoryIds = next.settings.fixedCategoryIds.map(kept);
  return next;
}

/** Inside a submit: completes the ledger to be written. That is the app's own tidying, not an edit of the user's. */
export const tidyLedger = (data, lang) => tidyData("ledger", () => { data.ledger = completeLedger(data.ledger, lang); });

/** Stores the completed ledger, so that the default categories keep their ids. */
export const keepLedger = ({ submit, lang }) => submit("money-setup", data => tidyLedger(data, lang));

/** The typed rate, or 0 when there is none. */
export const manualRate = text => {
  const value = Number(String(text || "").replace(",", "."));
  return value > 0 ? value : 0;
};

/** The newest usable rate already on the device; nothing is fetched. */
export const cachedRate = (ledger, currency, date) => core().cachedFxRate(ledger.meta.fxCache, currency, core().fxRequestDate(date));

// core's quick entry falls back to "Other" (or the first leaf) exactly like the old sheet; "-1" / "+1" pick the side.
const fallbackCategory = (ledger, kind, lang) => core().parseQuickEntry(kind === "income" ? "+1" : "-1", ledger, { lang }).draft?.categoryId || "";

// A guess reads the whole ledger: kept per ledger, note and side, so that a key on the amount does not ask again.
const guesses = new WeakMap();
function guessed(ledger, note, side) {
  if (!note) return ""; // nothing to go by, and asking would read the whole ledger
  let known = guesses.get(ledger);
  if (!known) guesses.set(ledger, known = new Map());
  const key = `${side} ${note}`;
  if (!known.has(key)) known.set(key, core().guessCategory(ledger, note, side, { normalized: true }).categoryId);
  return known.get(key);
}

/** The form after its note changed. A category picked by hand stays; so does a side (expense or income) chosen by hand. */
export function withGuess(value, ledger) {
  if (value.catTouched) return value;
  const id = guessed(ledger, value.note, value.kindTouched && value.kind === "income" ? 1 : -1);
  const category = ledger.categories.find(item => item.id === id);
  const kind = value.kindTouched ? value.kind : category?.kind || "expense";
  return { ...value, kind, categoryId: category?.kind === kind ? category.id : "" };
}

/**
 * {ok: false, error: "amount" | "date" | "category" | "rate" | "converted"} or {ok: true, ledger, transaction}. The ledger passed
 * in is not changed. id: the entry's id, fixed when its draft was made.
 */
export function buildEntry(ledger, value, { today, lang, id } = {}) {
  const book = core().normalize(ledger, { lang }); // also adds the default account when none is left
  const { defaultCurrency, perEntryCurrency } = book.settings;
  const currency = perEntryCurrency ? value.currency : defaultCurrency;
  const sum = evaluateExpression(value.expression, currency);
  if (!sum.ok) return { ok: false, error: "amount" };
  const date = value.date || today;
  if (date > today) return { ok: false, error: "date" };
  const categoryId = value.categoryId || fallbackCategory(book, value.kind, lang);
  const category = book.categories.find(item => item.id === categoryId && !item.isGroup);
  if (!category) return { ok: false, error: "category" };
  const accounts = book.accounts.filter(account => !account.archived);
  const account = accounts.find(item => item.id === value.accountId) || accounts[0];
  const note = value.note.trim();
  const amountMinor = category.kind === "income" ? sum.minor : -sum.minor;
  // A category nobody picked and nothing guessed stays "to review".
  const reason = value.categoryId && core().guessCategory(book, note, amountMinor).categoryReason || UNSORTED;
  let draft = { accountId: account.id, categoryId, note, date, amountMinor, currency, source: "manual", categoryReason: value.catTouched ? "" : reason };
  if (currency !== defaultCurrency) {
    const manual = manualRate(value.rate);
    const rate = manual ? { rate: manual, source: "manual", rateDate: date } : cachedRate(book, currency, date);
    if (!rate) return { ok: false, error: "rate" };
    draft = core().foreignEntryDraft(draft, rate, defaultCurrency);
    // The amount the ledger counts must hold up too (spec 3.5): not rounded to nothing, not past exact integers.
    if (!Number.isSafeInteger(draft.amountMinor) || !draft.amountMinor) return { ok: false, error: "converted" };
  }
  const added = core().addTransaction(book, draft, { lang });
  if (id) added.transaction.id = id;
  // Only a category someone chose or the guess found becomes a merchant rule; the fallback never does.
  const next = note && value.categoryId && (!value.catTouched || value.learn)
    ? core().learnCategoryRule(added.ledger, note, categoryId) : added.ledger;
  return { ok: true, ledger: next, transaction: next.transactions.find(entry => entry.id === added.transaction.id) };
}

/** Checks first, then writes through submit: {ok: true} or {ok: false, error}. */
export async function saveEntry({ submit, ledger, value, recordId, today, lang }) {
  const checked = buildEntry(ledger, value, { today, lang });
  if (!checked.ok) return checked;
  const result = await submit("money", data => {
    // Already there: an earlier try reached the disk and only its draft was left.
    if (data.ledger?.transactions?.some(entry => entry.id === recordId)) return;
    // Built from the record as it is now; the form's ledger only checked beforehand.
    tidyLedger(data, lang);
    const built = buildEntry(data.ledger, value, { today, lang, id: recordId });
    if (!built.ok) throw new Error(built.error);
    data.ledger = built.ledger;
  });
  return result.ok ? { ok: true } : { ok: false, error: "save" };
}
