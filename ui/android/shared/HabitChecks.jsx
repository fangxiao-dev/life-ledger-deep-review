// Habit check-offs (screen 04). Controlled: value is the ids done that day, onChange gets the next list. It saves
// nothing, picks no date and counts nothing (totals come from core through the caller).
// habits: [{id, name, icon, hint}], icon a key of the app's icon catalog, hint e.g. "3 times a week".
import React from "react";
import { ToggleButton } from "react-aria-components";
import { Icon } from "../../kit/Icon.jsx";
import { runMotion } from "../../kit/motion.js";
import "./mood.css";

export function HabitChecks({ habits, value, onChange, label, emptyText, isDisabled = false }) {
  if (!habits.length) return <p className="ll-habit-empty">{emptyText}</p>;
  const toggle = (id, on, slot) => {
    if (on) runMotion(slot, "habit");
    onChange(on ? [...value, id] : value.filter(item => item !== id));
  };
  return (
    <div className="ll-habits" role="group" aria-label={label}>
      {habits.map(habit => {
        const done = value.includes(habit.id);
        let slot = null; // what moves, so the button keeps its own pressed look
        return (
          <span key={habit.id} className="ll-habit-slot" ref={node => { slot = node; }}>
            <ToggleButton className="ll-habit" isDisabled={isDisabled} isSelected={done} onChange={on => toggle(habit.id, on, slot)}>
              {done
                ? <span className="ll-habit-check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M5 13l4 4L19 7" /></svg></span>
                : <Icon name={habit.icon} />}
              <span className="ll-habit-name">{habit.name}{habit.hint && <small>{habit.hint}</small>}</span>
            </ToggleButton>
          </span>
        );
      })}
    </div>
  );
}
