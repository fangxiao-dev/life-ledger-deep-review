// Segmented switch. Controlled: value is the selected key, onChange gets the next one.
// items: [{ key, label }]. wide: equal columns across the whole width (the capture panel's three sections).
import React from "react";
import { Tabs } from "../../kit/Tabs.jsx";
import "./shared.css";

export function Segmented({ items, value, onChange, label, wide = false }) {
  return (
    <Tabs label={label} selected={value} onSelect={onChange} boxProps={{ className: wide ? "ll-segmented ll-segmented-wide" : "ll-segmented" }}
      items={items.map(item => ({ key: item.key, content: item.label, "data-key": item.key }))} />
  );
}
