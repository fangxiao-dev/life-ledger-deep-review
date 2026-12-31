import assert from "node:assert/strict";
import test from "node:test";
import "../core/ledger-core.js";
import { currencyDecimals, evaluateExpression, fitExpression, formatExpression, pasteAmount, pressKey } from "../core/money-expression.js";

// Keys as the keypad sends them; "00" and "back" are written as "d" and "<" to keep the cases short.
const type = (keys, currency = "EUR", from = "") =>
  [...keys].reduce((text, key) => pressKey(text, key === "d" ? "00" : key === "<" ? "back" : key, currency), from);
const value = (keys, currency = "EUR") => evaluateExpression(type(keys, currency), currency);

test("adds and subtracts left to right in integer minor units", () => {
  assert.deepEqual(value("4.80+7.70"), { ok: true, minor: 1250 });
  assert.deepEqual(value("0.1+0.2"), { ok: true, minor: 30 });
  assert.deepEqual(value("10-20+15"), { ok: true, minor: 500 });
});

test("a second operator replaces the first and a trailing one is ignored", () => {
  assert.equal(type("5+-2"), "5-2");
  assert.deepEqual(value("5+-2"), { ok: true, minor: 300 });
  assert.deepEqual(value("5+"), { ok: true, minor: 500 });
  assert.deepEqual(value("5-"), { ok: true, minor: 500 });
  assert.equal(type("4.+"), "4+");
  assert.equal(type("-+"), "");
});

test("a result of zero or less cannot be submitted", () => {
  for (const keys of ["0", "0.00", "5-5", "5-7"]) assert.deepEqual(value(keys), { ok: false, reason: "not-positive" }, keys);
  assert.deepEqual(value(""), { ok: false, reason: "empty" });
});

test("leading zeros and repeated points are ignored", () => {
  assert.equal(type("007"), "7");
  assert.equal(type("00.5"), "0.5");
  assert.equal(type(".5"), "0.5");
  assert.equal(type("1..2.3"), "1.23");
  assert.equal(type("1+.5"), "1+0.5");
});

test("a decimal the currency does not have cannot be typed, in any term", () => {
  assert.equal(type("1.239"), "1.23");
  assert.equal(type("1.239+4.567-0.129"), "1.23+4.56-0.12");
  assert.equal(type("1.23d"), "1.23");
  assert.equal(type("500.5+2.", "JPY"), "5005+2");
  // Only single keys are accepted: a whole pasted or composed string is not one.
  for (const text of ["1.239", "12", "1,23", " 5"]) assert.equal(pressKey("7", text, "EUR"), "7", text);
});

test("a change of currency keeps only what the new one can show, and for good", () => {
  const yen = fitExpression("4.80+7.70", "JPY");
  assert.equal(yen, "4+7");
  assert.equal(fitExpression(yen, "EUR"), "4+7");
  assert.equal(fitExpression("1.239+2.5", "EUR"), "1.23+2.5");
  assert.equal(fitExpression("4.", "JPY"), "4");
  assert.equal(fitExpression("nonsense", "EUR"), "");
});

test("a pasted amount is read like the old sheet's field, then held to the currency", () => {
  const read = [["1.239", "1239"], ["1,239", "1239"], ["1.239,50", "1239.50"], ["1,239.50", "1239.50"], ["12,5", "12.50"], ["€ 12,50", "12.50"],
    ["12,50 EUR", "12.50"], ["5,123,000", "5123000"], ["007", "7"], ["1 239,50\n", "1239.50"], ["0,05", "0.05"]];
  for (const [text, expression] of read) assert.equal(pasteAmount(text, "EUR"), expression, text);
  for (const text of ["-5", "+5", "0", "", "abc", "1.2345", "1.234.56", "31.10.2026", "4+5", "12345678901234"]) assert.equal(pasteAmount(text, "EUR"), null, text);
  assert.equal(pasteAmount("1.239", "JPY"), "1239");
  assert.equal(pasteAmount("12,50", "JPY"), null, "yen has no decimals: refused, not cut");
});

test("the 00 key follows the digit rules", () => {
  assert.equal(type("d"), "0");
  assert.equal(type("5d"), "500");
  assert.equal(type("5.d"), "5.00");
  assert.equal(type("5.1d"), "5.10");
});

test("currencies without decimals refuse the point and ignore decimals typed before", () => {
  assert.equal(currencyDecimals("JPY"), 0);
  assert.equal(currencyDecimals("EUR"), 2);
  assert.equal(currencyDecimals("€"), 2);
  assert.equal(type("5.5", "JPY"), "55");
  assert.deepEqual(value("500+20", "JPY"), { ok: true, minor: 52000 });
  assert.deepEqual(evaluateExpression("4.80+7.70", "JPY"), { ok: true, minor: 1100 });
  assert.equal(formatExpression("4.80+7.70", "en", "JPY"), "4 + 7");
  assert.equal(type("<", "JPY", "4.80"), "");
});

test("huge numbers are limited, never rounded", () => {
  const most = "9".repeat(13);
  assert.equal(type(`${most}9`), most);
  assert.equal(type(`${most}d`), most);
  assert.deepEqual(value(`${most}.99`), { ok: true, minor: 999999999999999 });
  assert.deepEqual(evaluateExpression(`${most}9`, "EUR"), { ok: false, reason: "range" });
  assert.deepEqual(evaluateExpression(Array(10).fill(most).join("+"), "EUR"), { ok: false, reason: "range" });
});

test("backspace removes one character at a time, operators included, down to empty", () => {
  assert.equal(type("12+3<"), "12+");
  assert.equal(type("12+3<<"), "12");
  assert.equal(type("12+<-1"), "12-1");
  assert.equal(type("1.<<<"), "");
  assert.equal(type("<"), "");
});

test("a broken stored string is never turned into an amount", () => {
  for (const text of ["5+-2", "-5", "1,5", "abc", "1.2.3", null, undefined]) {
    assert.deepEqual(evaluateExpression(text, "EUR"), { ok: false, reason: "invalid" }, String(text));
    assert.equal(pressKey(text, "7", "EUR"), "7");
  }
  assert.equal(pressKey("7", "x", "EUR"), "7");
});

test("German shows a comma and the stored value does not depend on the language", () => {
  assert.equal(type("4,80+7,70"), type("4.80+7.70"));
  assert.equal(formatExpression("4.80+7.70", "de", "EUR"), "4,80 + 7,70");
  assert.equal(formatExpression("4.80-7", "zh", "EUR"), "4.80 − 7");
  assert.equal(formatExpression("4.80+", "en", "EUR"), "4.80 +");
  assert.equal(formatExpression("", "de", "EUR"), "");
});

// Independent of the module: BigInt only, no ledger parser.
function naive(text, decimals) {
  const terms = text.replace(/[.+-]+$/, "").match(/[+-]?[\d.]+/g);
  if (!terms) return { ok: false, reason: "empty" };
  let sum = 0n;
  for (const term of terms) {
    const [whole, fraction = ""] = term.replace(/^[+-]/, "").split(".");
    if (whole.length > 13) return { ok: false, reason: "range" };
    const minor = BigInt(whole) * 100n + BigInt((decimals ? fraction : "").padEnd(2, "0").slice(0, 2));
    sum += term.startsWith("-") ? -minor : minor;
    if (sum > BigInt(Number.MAX_SAFE_INTEGER) || -sum > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, reason: "range" };
  }
  return sum > 0n ? { ok: true, minor: Number(sum) } : { ok: false, reason: "not-positive" };
}

// Seeded, so a failure can be replayed.
function random(seed) {
  return limit => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
}

test("matches a BigInt evaluation of random expressions", () => {
  const next = random(20261231);
  const digits = count => Array.from({ length: count }, () => next(10)).join("");
  for (let round = 0; round < 3000; round += 1) {
    const currency = next(5) ? "EUR" : "JPY";
    const terms = Array.from({ length: 1 + next(12) }, () => {
      // Half the rounds use the longest numbers, where a float would lose the last digit.
      const whole = `${1 + next(9)}${digits(round % 2 ? 12 : next(6))}`;
      return `${whole}${next(2) ? `.${digits(next(3))}` : ""}`;
    });
    const text = terms.reduce((all, term) => `${all}${next(4) ? "+" : "-"}${term}`);
    assert.deepEqual(evaluateExpression(text, currency), naive(text, currencyDecimals(currency)), `${currency} ${text}`);
  }
});

test("random key presses always leave a valid expression that evaluates like BigInt", () => {
  const next = random(7);
  const keys = ["0", "1", "5", "9", "00", ".", "+", "-", "back"];
  for (let round = 0; round < 1000; round += 1) {
    const currency = next(5) ? "EUR" : "JPY";
    let text = "";
    for (let press = next(40); press > 0; press -= 1) {
      text = pressKey(text, keys[next(keys.length)], currency);
      assert.match(text, currency === "JPY" ? /^$|^(0|[1-9]\d*)([+-](0|[1-9]\d*))*[+-]?$/
        : /^$|^(0|[1-9]\d*)(\.\d{0,2})?([+-](0|[1-9]\d*)(\.\d{0,2})?)*[+-]?$/);
    }
    assert.deepEqual(evaluateExpression(text, currency), naive(text, currencyDecimals(currency)), `${currency} ${text}`);
  }
});
