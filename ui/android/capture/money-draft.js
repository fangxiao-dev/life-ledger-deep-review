// The money form's unsent input (contract capture-draft): what goes into its record, and what the form opens with.
// Pure; the records are kept by ../drafts.js under the form name "money".
import { fitExpression } from "../../../core/money-expression.js";
import { draftKey } from "../drafts.js";

// The stored record's key (scripts/android-native-check.mjs reads it on the device).
export const DRAFT_KEY = draftKey("money");

export function blankValue(ledger, today) {
  return {
    expression: "", kind: "expense", kindTouched: false, categoryId: "", catTouched: false, learn: false, note: "",
    accountId: ledger.accounts.find(account => !account.archived)?.id || "",
    currency: ledger.settings.defaultCurrency, rate: "", date: today, dateTouched: false,
  };
}

// A real day, not after today: a broken record must not reach the date formatting.
const isDay = (date, today) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today
  && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);

// Stored values are untrusted: a field of another type, or one that points at something gone, gets the blank one.
function restore(stored, ledger, blank) {
  const value = { ...blank };
  for (const key of Object.keys(blank)) if (typeof stored[key] === typeof blank[key]) value[key] = stored[key];
  if (value.kind !== "income") value.kind = "expense";
  if (!isDay(value.date, blank.date)) value.date = blank.date;
  if (!ledger.settings.perEntryCurrency || !/^[A-Z]{3}$/.test(value.currency)) value.currency = blank.currency;
  value.expression = fitExpression(value.expression, value.currency); // shown and booked alike
  if (!ledger.accounts.some(account => account.id === value.accountId && !account.archived)) value.accountId = blank.accountId;
  if (value.categoryId && !ledger.categories.some(item => item.id === value.categoryId && item.kind === value.kind && !item.archived && !item.isGroup)) {
    Object.assign(value, { categoryId: "", catTouched: false });
  }
  return value;
}

/** What the form opens with: {value, recordId, restored}. record: the stored one, if any. */
export function openDraft(record, { ledger, today, newId }) {
  const blank = blankValue(ledger, today);
  const usable = record && typeof record.recordId === "string" && record.values && typeof record.values === "object";
  // Saved already, only the draft was left behind: empty form, new id.
  if (!usable || ledger.transactions.some(entry => entry.id === record.recordId)) return { value: blank, recordId: newId(), restored: false };
  return { value: restore({ ...record.values, date: record.date }, ledger, blank), recordId: record.recordId, restored: true };
}

/** The record to keep, or null when nothing is written in the form. */
export function draftRecord(value, recordId, blank) {
  // A side alone is nothing written. A date is, once the user picked it; the spending card's day is not.
  const written = value.dateTouched && value.date !== blank.date
    || Object.keys(blank).some(key => !["date", "dateTouched", "kindTouched"].includes(key) && value[key] !== blank[key]);
  if (!written) return null;
  const { date, ...values } = value;
  return { date, recordId, base: null, values };
}
