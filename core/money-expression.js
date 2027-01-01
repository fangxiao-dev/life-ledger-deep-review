// The calculator expression of the Android amount keypad: digits, one "." per number, "+" and "-", left to right.
// The stored string is language independent ("4.80+7.70"). Values are integers in hundredths, as the ledger keeps
// every currency. Needs core/ledger-core.js loaded first (global LifeLedgerLedger).

// shortcut: 13 whole digits keep the ledger parser's Math.round(value * 100) exact; needs an integer parser to go higher.
const MAX_WHOLE = 13;
const CANONICAL = /^$|^\d+(\.\d*)?([+-]\d+(\.\d*)?)*[+-]?$/;

// Kept: an Intl format is slow to make, and this is asked on every key and render.
const known = new Map();
export function currencyDecimals(currency) {
  if (!known.has(currency)) {
    let digits = 2; // stored data may hold a code Intl rejects
    try { digits = Math.min(2, new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits); } catch { /* 2 */ }
    known.set(currency, digits);
  }
  return known.get(currency);
}

// Drops decimals the currency does not have; anything that is not an expression becomes "". pressKey never adds one, so
// this is for a stored expression and for a change of currency: keep the result, so nothing hidden stays behind.
export function fitExpression(expression, currency) {
  if (typeof expression !== "string" || !CANONICAL.test(expression)) return "";
  const decimals = currencyDecimals(currency);
  return expression.replace(/\.(\d*)/g, (_, fraction) => (decimals ? `.${fraction.slice(0, decimals)}` : ""));
}

/** key: "0".."9", "00", "." (or ","), "+", "-", "back". Returns the new expression; a refused key changes nothing. */
export function pressKey(expression, key, currency) {
  const text = fitExpression(expression, currency);
  if (key === "back") return text.slice(0, -1);
  if (key === "00") return pressKey(pressKey(text, "0", currency), "0", currency);
  if (key === "+" || key === "-") return text && text.replace(/[.+-]$/, "") + key;
  const term = text.split(/[+-]/).pop();
  const fraction = term.split(".")[1];
  const decimals = currencyDecimals(currency);
  if (key === "." || key === ",") return fraction !== undefined || !decimals ? text : `${text}${term ? "." : "0."}`;
  if (!/^\d$/.test(key)) return text;
  if (fraction !== undefined) return fraction.length < decimals ? text + key : text;
  if (term === "0") return text.slice(0, -1) + key;
  return term.length < MAX_WHOLE ? text + key : text;
}

/** {ok: true, minor} or {ok: false, reason: "empty" | "invalid" | "range" | "not-positive"}. */
export function evaluateExpression(expression, currency) {
  if (typeof expression !== "string" || !CANONICAL.test(expression)) return { ok: false, reason: "invalid" };
  const text = fitExpression(expression, currency).replace(/[.+-]+$/, "");
  if (!text) return { ok: false, reason: "empty" };
  let minor = 0;
  for (const [, sign, number] of text.matchAll(/([+-]?)(\d+(?:\.\d*)?)/g)) {
    if (number.split(".")[0].length > MAX_WHOLE) return { ok: false, reason: "range" };
    const value = globalThis.LifeLedgerLedger.parseAmountToken(number.replace(/\.$/, ""));
    minor += sign === "-" ? -value : value;
    if (!Number.isSafeInteger(minor)) return { ok: false, reason: "range" };
  }
  return minor > 0 ? { ok: true, minor } : { ok: false, reason: "not-positive" };
}

// A pasted amount, read as the old entry sheet reads its field (parseMoneyInput: "1.239" is 1239 in every language).
// The expression it becomes, or null: not an amount above zero, too long, or decimals the currency does not have.
export function pasteAmount(text, currency) {
  const minor = globalThis.LifeLedgerLedger.parseMoneyInput(text);
  if (minor === null) return null;
  const cents = minor % 100;
  const whole = String((minor - cents) / 100);
  const expression = cents ? `${whole}.${String(cents).padStart(2, "0")}` : whole;
  return whole.length <= MAX_WHOLE && fitExpression(expression, currency) === expression ? expression : null;
}

export function formatExpression(expression, lang, currency) {
  const text = fitExpression(expression, currency).replace(/[+-]/g, sign => (sign === "+" ? " + " : " − ")).trimEnd();
  return String(lang).startsWith("de") ? text.replaceAll(".", ",") : text;
}
