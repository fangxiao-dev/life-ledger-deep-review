// Mood and its reason (screen 04). Controlled: value is {mood, reason}, onChange gets the next one. It saves nothing
// and picks no date. mood is the stored value ("" for none); changing or clearing it leaves the reason alone.
// labels: {moods: {很好, 平静, 低落}, addReason, reason(text), title(mood), help, field, placeholder, done, close}.
import React, { useState } from "react";
import { Button, ToggleButton } from "react-aria-components";
import { BottomSheet } from "../../kit/BottomSheet.jsx";
import "./mood.css";

// Glyphs of docs/android-design/screens-html/04-capture-sheet.html.
const MOODS = [
  ["很好", "good", <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></>],
  ["平静", "calm", <><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10z" /><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" /></>],
  ["低落", "low", <><path d="M22 12a10.06 10.06 0 0 0-20 0Z" /><path d="M12 12v8a2 2 0 0 0 4 0" /><path d="M12 2v1" /></>],
];

export function MoodPicker({ value, onChange, labels, isDisabled = false }) {
  const [editing, setEditing] = useState(false);
  const reason = value.reason || "";
  const line = reason.replace(/\s+/g, " ").trim();
  return (
    <div className="ll-mood-picker">
      <div className="ll-mood-cards">
        {MOODS.map(([mood, tone, glyph]) => (
          <ToggleButton key={mood} className="ll-mood-card" data-tone={tone} isDisabled={isDisabled}
            isSelected={value.mood === mood} onChange={on => onChange({ ...value, mood: on ? mood : "" })}>
            <span className="ll-mood-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">{glyph}</svg>
            </span>
            <span>{labels.moods[mood]}</span>
          </ToggleButton>
        ))}
      </div>
      {(value.mood || line) && (
        <Button className="ll-mood-reason" isDisabled={isDisabled} onPress={() => setEditing(true)}>
          {line ? labels.reason(line) : labels.addReason}
        </Button>
      )}
      <BottomSheet level="picker" className="ll-mood-sub" open={editing} onOpenChange={setEditing} title={labels.title(labels.moods[value.mood])} closeLabel={labels.close}>
        <p className="ll-mood-help">{labels.help}</p>
        <textarea className="ll-mood-field" aria-label={labels.field} placeholder={labels.placeholder} maxLength={800} rows={4}
          value={reason} disabled={isDisabled} onChange={event => onChange({ ...value, reason: event.target.value })} />
        <Button className="ll-mood-primary" onPress={() => setEditing(false)}>{labels.done}</Button>
      </BottomSheet>
    </div>
  );
}
