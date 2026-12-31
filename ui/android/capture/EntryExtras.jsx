// The three controls screen 06 has no room for: account, manual rate and "remember". One component for both layouts
// still being decided: "inline" in the form, or "sheet" behind one "More" pill. Controlled.
import React, { useState } from "react";
import { Pill } from "../../kit/Pill.jsx";
import { OptionList, OptionPicker, PickerSheet } from "./Pickers.jsx";
import "./capture.css";

// foreign: the entry is in another currency. learnKey / categoryName: what "remember" would store, or "".
export function EntryExtras({ layout, t, value, onChange, accounts, foreign, learnKey, categoryName }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const choose = accounts.length > 1;
  const account = accounts.find(item => item.id === value.accountId) || accounts[0];
  const remember = value.catTouched && learnKey && categoryName;
  if (!choose && !foreign && !remember) return null;
  const set = patch => onChange({ ...value, ...patch });
  const rateField = foreign && (
    <label className="ll-money-rate"><span>{t.manualRate}</span>
      <input inputMode="decimal" autoComplete="off" value={value.rate} placeholder="—" onChange={event => set({ rate: event.target.value })} /></label>
  );
  const rememberField = remember && (
    <label className="ll-money-learn"><input type="checkbox" checked={value.learn} onChange={event => set({ learn: event.target.checked })} />
      <span>{t.learn(learnKey, categoryName)}</span></label>
  );
  if (layout === "sheet") {
    return (
      <>
        <Pill onPress={() => setOpen(true)}>{[choose && account.label, foreign && t.manualRate, remember && t.remember].filter(Boolean).join(" · ")} · {t.more} ▾</Pill>
        <PickerSheet open={open} onClose={close} title={t.options} closeLabel={t.close}>
          {choose && <OptionList groups={[{ label: t.account, items: accounts }]} value={account.id} onPick={accountId => set({ accountId })} />}
          {rateField}
          {rememberField}
        </PickerSheet>
      </>
    );
  }
  return (
    <>
      {choose && <Pill label={`${t.account} ${account.label}`} onPress={() => setOpen(true)}>{account.label} ▾</Pill>}
      {rateField}
      {rememberField}
      {choose && <OptionPicker open={open} onClose={close} title={t.account} closeLabel={t.close} groups={[{ items: accounts }]}
        value={account.id} onPick={accountId => set({ accountId })} />}
    </>
  );
}
