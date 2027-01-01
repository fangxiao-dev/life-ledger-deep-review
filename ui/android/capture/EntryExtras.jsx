// The three controls screen 06 has no room for: account, manual rate and "remember", behind one "More" pill. Controlled.
import React, { useState } from "react";
import { Pill } from "../../kit/Pill.jsx";
import { OptionList, PickerSheet } from "./Pickers.jsx";
import "./capture.css";

// foreign: the entry is in another currency. learnKey / categoryName: what "remember" would store, or "".
export function EntryExtras({ t, value, onChange, accounts, foreign, learnKey, categoryName }) {
  const [open, setOpen] = useState(false);
  const choose = accounts.length > 1;
  const account = accounts.find(item => item.id === value.accountId) || accounts[0];
  const remember = value.catTouched && learnKey && categoryName;
  if (!choose && !foreign && !remember) return null;
  const set = patch => onChange({ ...value, ...patch }, patch);
  return (
    <>
      <Pill onPress={() => setOpen(true)}>{[choose && account.label, foreign && t.manualRate, remember && t.remember].filter(Boolean).join(" · ")} · {t.more} ▾</Pill>
      <PickerSheet open={open} onClose={() => setOpen(false)} title={t.options} closeLabel={t.close}>
        {choose && <OptionList groups={[{ label: t.account, items: accounts }]} value={account.id} onPick={accountId => set({ accountId })} />}
        {foreign && (
          <label className="ll-money-rate"><span>{t.manualRate}</span>
            <input inputMode="decimal" autoComplete="off" value={value.rate} placeholder="—" onChange={event => set({ rate: event.target.value })} /></label>
        )}
        {remember && (
          <label className="ll-money-learn"><input type="checkbox" checked={value.learn} onChange={event => set({ learn: event.target.checked })} />
            <span>{t.learn(learnKey, categoryName)}</span></label>
        )}
      </PickerSheet>
    </>
  );
}
