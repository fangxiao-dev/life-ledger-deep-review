// The money form of the capture panel (screen 06). Controlled: it shows the draft in `value` and reports the next
// one with onChange. It saves nothing and picks no category, rate or date on its own; the caller does.
// Needs core/ledger-core.js loaded (global LifeLedgerLedger) for amounts and conversion.
// value: {expression, kind, kindTouched, categoryId, catTouched, note, accountId, currency, date, dateTouched, rate, learn}
import React, { useLayoutEffect, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { Pill } from "../../kit/Pill.jsx";
import { animate } from "../../kit/motion.js";
import { currencyDecimals, evaluateExpression, fitExpression, formatExpression, pasteAmount, pressKey } from "../../../core/money-expression.js";
import { CalcKeypad } from "../shared/CalcKeypad.jsx";
import { Segmented } from "../shared/Segmented.jsx";
import { CategoryPicker, DatePicker, OptionPicker } from "./Pickers.jsx";
import { EntryExtras } from "./EntryExtras.jsx";
import { quickCategories } from "./categories.js";
import { manualRate } from "./money-submit.js";
import { useHardwareInput } from "./hardware-input.js";
import { AmountDisplay } from "./AmountDisplay.jsx";
import { moneyText } from "./money-text.js";
import "./capture.css";

const ledger = () => globalThis.LifeLedgerLedger;

const symbolOf = (currency, locale) => new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
  .formatToParts(0).find(part => part.type === "currency").value;

// categories: the ledger's own.  recentIds: used lately, newest first.  accounts: [{id, label}].
// currencies: codes, or null when an entry cannot choose one.  rate: the cached {rate, rateDate, source} for this currency and date, or null.
// learnKey: what "remember" would be stored under, or "".  error: a key of moneyText.error, or "".
// onError("paste"): a paste that is no amount; the value stays.
// readClipboard(): the clipboard's text; without it there is no "Paste" on a long press.
// saving: false, true (nothing can be changed or sent) or "slow" (and the panel says it is still saving).
// extras: the EntryExtras layout, "sheet" (behind "More", the default until decided) or "inline".
export function MoneyEntry({ lang = "zh", value, onChange, onSubmit, onError, today, categories, recentIds = [], accounts, currencies, baseCurrency,
  rate = null, learnKey = "", error = "", saving = false, draftRestored = false, extras = "sheet", readClipboard }) {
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

  // The clipboard answers later: the form may have changed, or a save begun, by then.
  const latest = useRef(null);
  latest.current = { value, saving, onChange, onError };
  const paste = text => {
    const now = latest.current;
    if (now.saving) return;
    const expression = pasteAmount(text, now.value.currency);
    if (expression === null) now.onError?.("paste");
    else now.onChange({ ...now.value, expression });
  };
  const form = useRef(null);
  useHardwareInput(form, {
    enabled: !saving,
    onKey: key => set({ expression: pressKey(value.expression, key, value.currency) }),
    onPaste: paste,
    onEnter: onSubmit,
  });
  const slow = saving === "slow";

  const name = category => ledger().localizedCategoryName(category, lang) || category.name;
  const chosen = categories.find(category => category.id === value.categoryId);
  const pick = categoryId => set({ categoryId, catTouched: true });

  const foreign = value.currency !== baseCurrency;
  const manual = manualRate(value.rate);
  const used = manual ? { rate: manual, source: "manual", rateDate: value.date } : rate;
  const converted = foreign && used && result.ok
    ? ledger().foreignEntryDraft({ amountMinor: result.minor, currency: value.currency }, used, baseCurrency).amountMinor : null;

  return (
    <div ref={form} className="ll-money" data-kind={value.kind}>
      <div className="ll-money-info" inert={saving || undefined}>
        <div className="ll-money-top">
          <Segmented label={t.kind} value={value.kind} items={[{ key: "expense", label: t.expense }, { key: "income", label: t.income }]}
            onChange={kind => set({ kind, kindTouched: true, categoryId: "", catTouched: false, learn: false })} />
          <div className="ll-money-meta">
            {currencies && <Pill label={`${t.currency} ${value.currency}`} onPress={() => setPicker("currency")}>{value.currency} ▾</Pill>}
            <Pill label={`${t.date} ${day(value.date)}`} onPress={() => setPicker("date")}>{day(value.date)} ▾</Pill>
          </div>
        </div>
        {draftRestored && value.date !== today && (
          <p className="ll-money-draft"><span>{t.draftDate(day(value.date))}</span>
            <Button className="ll-money-link" onPress={() => set({ date: today, dateTouched: true })}>{t.toToday}</Button></p>
        )}

        <div className="ll-money-stage">
          {sum && <span className="ll-money-expression">{t.expression} {formatExpression(value.expression, lang, value.currency)}</span>}
          <AmountDisplay symbol={symbolOf(value.currency, t.locale)} shown={shown} empty={!value.expression} numberRef={amount} t={t}
            disabled={Boolean(saving)} readClipboard={readClipboard} onPaste={paste} />
          {foreign && (
            <p className="ll-money-fx">
              {used ? `1 ${value.currency} = ${used.rate.toFixed(4)} ${baseCurrency} · ${t[used.source] || t.cached} ${day(used.rateDate)}${converted === null ? "" : ` → ${ledger().formatMoney(converted, baseCurrency, t.locale)}`}` : t.noRate}
            </p>
          )}
          <Button data-money-category="" className="ll-money-category" onPress={() => setPicker("category")}>
            {chosen && !value.catTouched && <span className="ll-money-badge">{t.auto}</span>}
            <span>{chosen ? name(chosen) : t.choose} ▾</span>
          </Button>
        </div>

        <div className="ll-money-chips">
          {quickCategories(categories, value.kind).map(category => (
            <Pill key={category.id} selected={category.id === value.categoryId} onChange={() => pick(category.id)}>{name(category)}</Pill>
          ))}
        </div>
        <label className="ll-money-note">
          <input data-money-note="" value={value.note} maxLength={500} autoComplete="off" enterKeyHint="done" aria-label={t.note} placeholder={t.noteHint}
            onChange={event => set({ note: event.target.value })} />
          <span aria-hidden="true">{t.note}</span>
        </label>
        <EntryExtras layout={extras} t={t} value={value} onChange={onChange} accounts={accounts} foreign={foreign}
          learnKey={learnKey} categoryName={chosen ? name(chosen) : ""} />
      </div>

      <div className="ll-money-side">
        {error && <p className="ll-money-error" role="alert">{t.error[error]}</p>}
        {slow && <p className="ll-money-status" role="status">{t.saving}…</p>}
        <div className="ll-money-keys">
          <CalcKeypad value={value.expression} onChange={expression => set({ expression })} currency={value.currency}
            decimal={comma ? "," : "."} labels={t} isDisabled={Boolean(saving)}
            confirm={{ label: slow ? t.saving : t.save, isDisabled: Boolean(saving), onPress: onSubmit }} />
        </div>
      </div>

      <CategoryPicker open={picker === "category"} onClose={close} t={t} categories={categories} kind={value.kind} recentIds={recentIds}
        name={name} value={value.categoryId} onPick={pick} />
      {currencies && <OptionPicker open={picker === "currency"} onClose={close} title={t.currency} closeLabel={t.close}
        groups={[{ items: currencies.map(code => ({ id: code, label: code })) }]} value={value.currency} onPick={currency => set({ currency, rate: "", expression: fitExpression(value.expression, currency) })} />}
      <DatePicker open={picker === "date"} onClose={close} title={t.date} closeLabel={t.close} value={value.date} max={today} locale={t.locale}
        prevLabel={t.prevMonth} nextLabel={t.nextMonth} onPick={date => set({ date, dateTouched: true })} />
    </div>
  );
}
