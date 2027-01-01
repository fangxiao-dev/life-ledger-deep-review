// Segmented switch. Controlled: value is the selected key, onChange gets the next one.
// items: [{ key, label }]. wide: equal columns across the whole width (the capture panel's three sections).
// manual: arrow keys only move focus (for a segment that opens something). locked: nothing can be chosen.
import React from "react";
import { Tabs } from "../../kit/Tabs.jsx";
import "./shared.css";

export function Segmented({ items, value, onChange, label, wide = false, manual = false, locked = false, boxProps }) {
  return (
    <Tabs label={label} manual={manual} selected={value} onSelect={onChange} boxProps={{ ...boxProps, className: wide ? "ll-segmented ll-segmented-wide" : "ll-segmented", inert: locked || undefined }}
      items={items.map(item => ({ key: item.key, content: item.label, "data-key": item.key }))} />
  );
}
