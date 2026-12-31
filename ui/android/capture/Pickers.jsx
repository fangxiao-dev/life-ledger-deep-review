// The pickers of the money form: categories with a search, one list picker (account, currency) and a month
// calendar. Controlled; each is a Back layer of level "picker". The system's own date input cannot register as one.
import React, { useEffect, useState } from "react";
import { Button } from "react-aria-components";
import { BottomSheet } from "../../kit/BottomSheet.jsx";
import { ListRow } from "../../kit/ListRow.jsx";
import { categorySections } from "./categories.js";
import "./capture.css";

export function PickerSheet({ open, onClose, title, closeLabel, children }) {
  return (
    <BottomSheet level="picker" className="ll-picker-sheet" open={open} onOpenChange={next => { if (!next) onClose(); }} title={title} closeLabel={closeLabel}>
      {children}
    </BottomSheet>
  );
}

// groups: [{ label?, items: [{ id, label }] }]
export function OptionList({ groups, value, onPick }) {
  return groups.map(group => (
    <section key={group.label || ""}>
      {group.label && <h3 className="ll-picker-group">{group.label}</h3>}
      {group.items.map(item => <ListRow key={item.id} title={item.label} value={item.id === value ? "✓" : ""} onPress={() => onPick(item.id)} />)}
    </section>
  ));
}

export function OptionPicker({ groups, value, onPick, ...sheet }) {
  return (
    <PickerSheet {...sheet}>
      <OptionList groups={groups} value={value} onPick={id => { onPick(id); sheet.onClose(); }} />
    </PickerSheet>
  );
}

// Mounted with the sheet, so every opening starts without a search. The field is not focused on opening: the system
// keyboard would cover the list.
function CategoryList({ t, categories, kind, recentIds, name, value, onPick }) {
  const [query, setQuery] = useState("");
  const titles = { recent: t.recent, top: t.ungrouped, income: t.income };
  const groups = categorySections(categories, { query, kind, recentIds }).map(section => ({
    label: section.group ? name(section.group) : titles[section.id],
    items: section.items.map(category => ({ id: category.id, label: name(category) })),
  }));
  return (
    <div data-money-categories="">
      <input className="ll-picker-search" type="search" autoComplete="off" enterKeyHint="search" aria-label={t.search} placeholder={t.search}
        value={query} onChange={event => setQuery(event.target.value)} />
      {groups.length ? <OptionList groups={groups} value={value} onPick={onPick} /> : <p className="ll-picker-none">{t.noMatch}</p>}
    </div>
  );
}

export function CategoryPicker({ open, onClose, t, onPick, ...list }) {
  return (
    <PickerSheet open={open} onClose={onClose} title={t.category} closeLabel={t.close}>
      <CategoryList t={t} {...list} onPick={id => { onPick(id); onClose(); }} />
    </PickerSheet>
  );
}

const monthOf = (year, month) => new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);

// value and max are "YYYY-MM-DD"; days after max cannot be picked. Weeks start on Monday, like the app's calendars.
export function DatePicker({ value, max, onPick, locale, prevLabel, nextLabel, ...sheet }) {
  const [shown, setShown] = useState(value.slice(0, 7));
  useEffect(() => { if (sheet.open) setShown(value.slice(0, 7)); }, [sheet.open, value]);
  const [year, month] = shown.split("-").map(Number);
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const format = (date, options) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(date);
  return (
    <PickerSheet {...sheet}>
      <div className="ll-calendar">
        <div className="ll-calendar-head">
          <Button className="ll-calendar-step" aria-label={prevLabel} onPress={() => setShown(monthOf(year, month - 2))}>‹</Button>
          <strong aria-live="polite">{format(new Date(Date.UTC(year, month - 1, 1)), { year: "numeric", month: "long" })}</strong>
          <Button className="ll-calendar-step" aria-label={nextLabel} isDisabled={shown >= max.slice(0, 7)} onPress={() => setShown(monthOf(year, month))}>›</Button>
        </div>
        <div className="ll-calendar-grid">
          {/* 2024-01-01 was a Monday. */}
          {[1, 2, 3, 4, 5, 6, 7].map(day => <span key={`w${day}`} aria-hidden="true">{format(new Date(Date.UTC(2024, 0, day)), { weekday: "narrow" })}</span>)}
          {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
          {Array.from({ length: days }, (_, i) => {
            const date = `${shown}-${String(i + 1).padStart(2, "0")}`;
            return (
              <Button key={date} className="ll-calendar-day" data-date={date} data-selected={date === value || undefined} isDisabled={date > max}
                aria-label={format(new Date(`${date}T00:00:00Z`), { dateStyle: "full" })} onPress={() => { onPick(date); sheet.onClose(); }}>{i + 1}</Button>
            );
          })}
        </div>
      </div>
    </PickerSheet>
  );
}
