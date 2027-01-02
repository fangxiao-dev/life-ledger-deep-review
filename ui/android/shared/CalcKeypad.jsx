// The calculator keypad (screen 06). Controlled: value is the stored expression, onChange gets the next one.
// It saves nothing and decides nothing; the arithmetic is core/money-expression.js. Every text comes from the caller.
// Its keys type as the finger goes down; only the save key waits for the release (ui/kit/Key.jsx).
import React from "react";
import { Key } from "../../kit/Key.jsx";
import { currencyDecimals, pressKey } from "../../../core/money-expression.js";
import "./shared.css";

const icon = d => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const BACKSPACE = "M21 5H9l-6 7 6 7h12zM17 9l-5 6M12 9l5 6";
const CHECK = "M5 13l4 4L19 7";

export function CalcKeypad({ value, onChange, currency, decimal = ".", labels, confirm, isDisabled }) {
  const key = (code, face = code, more = {}) => (
    <Key key={code} data-money-key={code} isDisabled={isDisabled} onType={() => onChange(pressKey(value, code, currency))} {...more}>{face}</Key>
  );
  const op = (code, face, label) => key(code, face, { variant: "op", label });
  return (
    <div className="ll-keypad">
      {["7", "8", "9"].map(code => key(code))}
      {op("back", icon(BACKSPACE), labels.backspace)}
      {["4", "5", "6"].map(code => key(code))}
      {op("+", "+", labels.plus)}
      {["1", "2", "3"].map(code => key(code))}
      {op("-", "−", labels.minus)}
      {key(".", decimal, { isDisabled: isDisabled || !currencyDecimals(currency) })}
      {key("0")}
      {key("00", <span className="ll-key-sub">00</span>)}
      <Key variant="confirm" data-money-save="" isDisabled={confirm.isDisabled} onPress={confirm.onPress}>{icon(CHECK)}<span>{confirm.label}</span></Key>
    </div>
  );
}
