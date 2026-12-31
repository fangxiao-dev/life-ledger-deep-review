// The money form's unsent input (contract capture-draft), kept on the device. Pure: the caller passes the storage.
import { evaluateExpression } from "../../../core/money-expression.js";

export const DRAFT_KEY = "life-ledger-android-draft-money";

export function blankValue(ledger, today) {
  return {
    expression: "", kind: "expense", kindTouched: false, categoryId: "", catTouched: false, learn: false, note: "",
    accountId: ledger.accounts.find(account => !account.archived)?.id || "",
    currency: ledger.settings.defaultCurrency, rate: "", date: today,
  };
}

// Stored values are untrusted: a field of another type, or one that points at something gone, gets the blank one.
function restore(stored, ledger, blank) {
  const value = { ...blank };
  for (const key of Object.keys(blank)) if (typeof stored[key] === typeof blank[key]) value[key] = stored[key];
  if (value.kind !== "income") value.kind = "expense";
  if (evaluateExpression(value.expression, value.currency).reason === "invalid") value.expression = "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.date)) value.date = blank.date;
  if (!ledger.settings.perEntryCurrency || !/^[A-Z]{3}$/.test(value.currency)) value.currency = blank.currency;
  if (!ledger.accounts.some(account => account.id === value.accountId && !account.archived)) value.accountId = blank.accountId;
  if (value.categoryId && !ledger.categories.some(item => item.id === value.categoryId && item.kind === value.kind && !item.archived && !item.isGroup)) {
    Object.assign(value, { categoryId: "", catTouched: false });
  }
  return value;
}

/**
 * What the form opens with: {value, recordId, restored}. raw: the stored string or null. pending: this draft's submit
 * has not reported yet, so its entry being in the ledger does not mean it reached the disk.
 */
export function openDraft(raw, { ledger, today, newId, pending = false }) {
  const blank = blankValue(ledger, today);
  let draft = null;
  try { draft = JSON.parse(raw); } catch { /* unreadable: start empty */ }
  const usable = draft && typeof draft.recordId === "string" && draft.values && typeof draft.values === "object";
  // Saved already, only the draft was left behind: empty form, new id.
  if (!usable || !pending && ledger.transactions.some(entry => entry.id === draft.recordId)) {
    return { value: blank, recordId: newId(), restored: false };
  }
  return { value: restore({ ...draft.values, date: draft.date }, ledger, blank), recordId: draft.recordId, restored: true };
}

/** Writes the draft, or removes it once the form is blank again. False when the device could not store it. */
export function writeDraft(storage, value, recordId, blank) {
  try {
    if (Object.keys(blank).every(key => value[key] === blank[key])) storage.removeItem(DRAFT_KEY);
    else {
      const { date, ...values } = value;
      storage.setItem(DRAFT_KEY, JSON.stringify({ date, recordId, base: null, values }));
    }
    return true;
  } catch {
    return false;
  }
}
