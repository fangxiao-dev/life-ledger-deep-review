// The money form's rules for ../draft-session.js. A stored row holds only what the user touched, with its date and the
// entry's id; everything else is worked out again at each opening, from the ledger as it is and today.
import { fitExpression } from "../../../core/money-expression.js";
import { withGuess } from "./money-submit.js";

export function blankValue(ledger, day) {
  return {
    expression: "", kind: "expense", kindTouched: false, categoryId: "", catTouched: false, learn: false, note: "",
    accountId: ledger.accounts.find(account => !account.archived)?.id || "",
    currency: ledger.settings.defaultCurrency, rate: "", date: day,
  };
}

// A real day, not after today: a broken row must not reach the date formatting.
export const isDay = (date, today) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today
  && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);

// A typed rate is for one entry currency, on one day, into one default currency.
const rateKey = (value, base) => `${value.currency} ${value.date} ${base}`;

const TOUCHABLE = ["expression", "note", "rate", "kind", "categoryId", "accountId", "currency", "learn"];

/** What the form shows: the untouched values as of now, the touched ones over them where they still hold. */
export function viewValue(row, ledger, today) {
  const blank = blankValue(ledger, isDay(row.date, today) ? row.date : today);
  const value = { ...blank };
  for (const key of TOUCHABLE) if (typeof row.values[key] === typeof blank[key]) value[key] = row.values[key];
  if (value.kind !== "income") value.kind = "expense";
  value.kindTouched = row.values.kind === value.kind;
  // An amount keeps the currency it was typed in. Without the per-entry choice there is only the default one: an amount
  // typed in another is not booked as if it were that; it goes, the note and the date stay.
  const only = !ledger.settings.perEntryCurrency;
  if (only && row.values.currency && row.values.currency !== blank.currency) value.expression = "";
  if (only || !/^[A-Z]{3}$/.test(value.currency)) value.currency = blank.currency;
  value.expression = fitExpression(value.expression, value.currency); // shown and booked alike
  // Under another of the three it counts as not typed; back under the same ones it is there again.
  if (row.values.rateFor !== rateKey(value, blank.currency)) value.rate = "";
  if (!ledger.accounts.some(account => account.id === value.accountId && !account.archived)) value.accountId = blank.accountId;
  value.catTouched = ledger.categories.some(item => item.id === value.categoryId && item.kind === value.kind && !item.archived && !item.isGroup);
  return value.catTouched ? value : withGuess({ ...value, categoryId: "" }, ledger);
}

/** patch: what the user just changed; shown: what the form showed. date: null is "use today", which takes a picked date back. */
export function changeRow(row, patch, shown, today, base) {
  const values = { ...row.values };
  for (const key of TOUCHABLE) if (key in patch) values[key] = patch[key];
  if ("categoryId" in patch && !patch.categoryId) delete values.categoryId; // the side changed: nothing chosen
  // Kept with what was touched, because they would be worked out differently later: the currency an amount was typed
  // in, what a rate was typed for, and the side a category was picked on.
  if ("rate" in patch) values.rateFor = rateKey(shown, base);
  if ("expression" in patch && !("currency" in patch)) values.currency = shown.currency;
  if (patch.categoryId && !("kind" in patch)) values.kind = shown.kind;
  let { date } = row;
  if (patch.date === null) {
    delete values.date;
    date = today;
  } else if (patch.date !== undefined) {
    values.date = date = patch.date;
  }
  return { ...row, date, values };
}

/** ledger(): the ledger with its categories. commit(value, id): writes the entry. */
export function moneyRules({ ledger, today, newId, commit }) {
  const view = row => viewValue(row, ledger(), today());
  return {
    fresh: day => ({ recordId: newId(), date: day || today(), values: {} }),
    valid: row => typeof row?.recordId === "string" && typeof row.date === "string" && Boolean(row.values) && typeof row.values === "object",
    view,
    change: (row, patch) => changeRow(row, patch, view(row), today(), ledger().settings.defaultCurrency),
    // An amount, a note or a date picked by hand (today's too) is a draft; only choices are not (AM-15, I7).
    holds: row => Boolean(row.values.expression || row.values.note) || "date" in row.values,
    done: row => ledger().transactions.some(entry => entry.id === row.recordId),
    commit: row => commit(view(row), row.recordId),
  };
}
