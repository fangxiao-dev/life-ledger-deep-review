// The money form of the capture panel (screen 06). Controlled: it shows the draft in `value` and reports the next
// one with onChange. It saves nothing and picks no category, rate or date on its own; the caller does.
// Needs core/ledger-core.js loaded (global LifeLedgerLedger) for amounts and conversion.
// value: {expression, kind, categoryId, catTouched, note, accountId, currency, date, rate, learn}
import React, { useLayoutEffect, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { Pill } from "../../kit/Pill.jsx";
import { animate } from "../../kit/motion.js";
import { currencyDecimals, evaluateExpression, formatExpression } from "../../../core/money-expression.js";
import { CalcKeypad } from "../shared/CalcKeypad.jsx";
import { Segmented } from "../shared/Segmented.jsx";
import { DatePicker, OptionList, OptionPicker, PickerSheet } from "./Pickers.jsx";
import { moneyText } from "./money-text.js";
import "./capture.css";

const ledger = () => globalThis.LifeLedgerLedger;

const symbolOf = (currency, locale) => new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
  .formatToParts(0).find(part => part.type === "currency").value;

// categories: [{id, label, kind, group, quick}] (quick: place in the chip row, 0 for none)  accounts: [{id, label}]  currencies: codes, or null when an entry
// cannot choose one.  rate: the cached {rate, rateDate, source} for this currency and date, or null.
// learnKey: what "remember" would be stored under, or "".  error: "" | "amount" | "rate" | "save".
// extras: where account, manual rate and "remember" sit; "sheet" puts them behind one "More" pill.
export function MoneyEntry({ lang = "zh", value, onChange, onSubmit, today, categories, accounts, currencies, baseCurrency,
  rate = null, learnKey = "", error = "", saving = false, draftRestored = false, extras = "inline" }) {
  const t = moneyText[lang] || moneyText.en;
  const [picker, setPicker] = useState("");
  const close = () => setPicker("");
  const set = patch => onChange({ ...value, ...patch });
  const comma = lang === "de";
  const day = date => new Intl.DateTimeFormat(t.locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

  const result = evaluateExpression(value.expression, value.currency);
  const sum = /[+-]/.test(value.expression);
  const fixed = minor => (minor / 100).toFixed(currencyDecimals(value.currency)).replace(".", comma ? "," : ".");
  const shown = sum ? (result.ok ? fixed(result.minor) : "—") : formatExpression(value.expression, lang, value.currency) || "0";

  // The newest digit rises into place (SPEC e, row 5).
  const amount = useRef(null);
  const length = useRef(value.expression.length);
  useLayoutEffect(() => {
    if (value.expression.length > length.current) animate(amount.current, "keypad", "digit");
    length.current = value.expression.length;
  }, [value.expression]);

  const list = categories.filter(category => category.kind === value.kind);
  const chosen = categories.find(category => category.id === value.categoryId);
  // Ungrouped ones first: under a group's heading they would read as part of it.
  const groups = [...new Set(["", ...list.map(category => category.group)])]
    .map(label => ({ label, items: list.filter(category => category.group === label) })).filter(group => group.items.length);
  const pick = categoryId => set({ categoryId, catTouched: true, learn: false });

  const foreign = value.currency !== baseCurrency;
  const manual = Number(value.rate.replace(",", "."));
  const used = manual > 0 ? { rate: manual, source: "manual", rateDate: value.date } : rate;
  const converted = foreign && used && result.ok
    ? ledger().foreignEntryDraft({ amountMinor: result.minor, currency: value.currency }, used, baseCurrency).amountMinor : null;

  const remember = value.catTouched && learnKey && chosen;
  const account = accounts.find(item => item.id === value.accountId) || accounts[0];
  const accountList = [{ items: accounts }];
  const manualField = (
    <label className="ll-money-rate"><span>{t.manualRate}</span>
      <input inputMode="decimal" autoComplete="off" value={value.rate} placeholder="—" onChange={event => set({ rate: event.target.value })} /></label>
  );
  const rememberField = remember && (
    <label className="ll-money-learn"><input type="checkbox" checked={value.learn} onChange={event => set({ learn: event.target.checked })} />
      <span>{t.learn(learnKey, chosen.label)}</span></label>
  );
  const inline = extras === "inline";

  return (
    <div className="ll-money" data-kind={value.kind}>
      <div className="ll-money-info" inert={saving || undefined}>
        <div className="ll-money-top">
          <Segmented label={t.kind} value={value.kind} items={[{ key: "expense", label: t.expense }, { key: "income", label: t.income }]}
            onChange={kind => set({ kind, categoryId: "", catTouched: false, learn: false })} />
          <div className="ll-money-meta">
            {inline && accounts.length > 1 && <Pill label={`${t.account} ${account.label}`} onPress={() => setPicker("account")}>{account.label} ▾</Pill>}
            {currencies && <Pill label={`${t.currency} ${value.currency}`} onPress={() => setPicker("currency")}>{value.currency} ▾</Pill>}
            <Pill label={`${t.date} ${day(value.date)}`} onPress={() => setPicker("date")}>{day(value.date)} ▾</Pill>
          </div>
        </div>
        {draftRestored && value.date !== today && (
          <p className="ll-money-draft"><span>{t.draftDate(day(value.date))}</span>
            <Button className="ll-money-link" onPress={() => set({ date: today })}>{t.toToday}</Button></p>
        )}

        <div className="ll-money-stage">
          {sum && <span className="ll-money-expression">{t.expression} {formatExpression(value.expression, lang, value.currency)}</span>}
          <output className="ll-money-amount">
            <span className="ll-money-symbol" aria-hidden="true">{symbolOf(value.currency, t.locale)}</span>
            <span ref={amount} className="ll-money-number" data-empty={value.expression ? undefined : ""}>{shown}</span>
            <span className="ll-money-cursor" aria-hidden="true" />
          </output>
          {foreign && (
            <p className="ll-money-fx">
              {used ? `1 ${value.currency} = ${used.rate.toFixed(4)} ${baseCurrency} · ${t[used.source] || t.cached} ${day(used.rateDate)}${converted === null ? "" : ` → ${ledger().formatMoney(converted, baseCurrency, t.locale)}`}` : t.noRate}
            </p>
          )}
          <Button className="ll-money-category" onPress={() => setPicker("category")}>
            {chosen && !value.catTouched && <span className="ll-money-badge">{t.auto}</span>}
            <span>{chosen ? chosen.label : t.choose} ▾</span>
          </Button>
        </div>

        <div className="ll-money-chips">
          {list.filter(category => category.quick).sort((a, b) => a.quick - b.quick).map(category => (
            <Pill key={category.id} selected={category.id === value.categoryId} onChange={() => pick(category.id)}>{category.label}</Pill>
          ))}
        </div>
        <label className="ll-money-note">
          <input value={value.note} maxLength={500} autoComplete="off" enterKeyHint="done" aria-label={t.note} placeholder={t.noteHint}
            onChange={event => set({ note: event.target.value })} />
          <span aria-hidden="true">{t.note}</span>
        </label>
        {inline && foreign && manualField}
        {inline && rememberField}
        {!inline && (accounts.length > 1 || foreign || remember) && (
          <Pill onPress={() => setPicker("more")}>{[accounts.length > 1 && account.label, foreign && t.manualRate, remember && t.remember].filter(Boolean).join(" · ")} · {t.more} ▾</Pill>
        )}
      </div>

      <div className="ll-money-side">
        {error && <p className="ll-money-error" role="alert">{t.error[error]}</p>}
        {saving && <p className="ll-money-status" role="status">{t.saving}…</p>}
        <div className="ll-money-keys">
          <CalcKeypad value={value.expression} onChange={expression => set({ expression })} currency={value.currency}
            decimal={comma ? "," : "."} labels={t} isDisabled={saving}
            confirm={{ label: saving ? t.saving : t.save, isDisabled: saving, onPress: onSubmit }} />
        </div>
      </div>

      <OptionPicker open={picker === "category"} onClose={close} title={t.category} closeLabel={t.close} groups={groups} value={value.categoryId} onPick={pick} />
      <OptionPicker open={picker === "account"} onClose={close} title={t.account} closeLabel={t.close} groups={accountList} value={account?.id} onPick={accountId => set({ accountId })} />
      {currencies && <OptionPicker open={picker === "currency"} onClose={close} title={t.currency} closeLabel={t.close}
        groups={[{ items: currencies.map(code => ({ id: code, label: code })) }]} value={value.currency} onPick={currency => set({ currency, rate: "" })} />}
      <DatePicker open={picker === "date"} onClose={close} title={t.date} closeLabel={t.close} value={value.date} max={today} locale={t.locale}
        prevLabel={t.prevMonth} nextLabel={t.nextMonth} onPick={date => set({ date })} />
      {!inline && (
        <PickerSheet open={picker === "more"} onClose={close} title={t.options} closeLabel={t.close}>
          {accounts.length > 1 && <OptionList groups={[{ label: t.account, items: accounts }]} value={account.id} onPick={accountId => set({ accountId })} />}
          {foreign && manualField}
          {rememberField}
        </PickerSheet>
      )}
    </div>
  );
}
