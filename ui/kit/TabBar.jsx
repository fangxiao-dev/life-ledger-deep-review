// Bottom bar: destinations split evenly around the "+" button. Positioning belongs to the shell.
import React from "react";
import { Button } from "react-aria-components";
import { AddButton } from "./AddButton.jsx";
import "./android.css";

// items: [{ key, label, icon }] (an even number); add: { label, onPress }.
export function TabBar({ label, items, selected, onSelect, add }) {
  const tab = item => (
    <Button key={item.key} className="kit-tab" data-kit="tab" aria-current={item.key === selected ? "page" : undefined}
      onPress={() => onSelect(item.key)}>
      <span className="kit-tab-icon" aria-hidden="true">{item.icon}</span>
      <span className="kit-tab-label">{item.label}</span>
    </Button>
  );
  const half = items.length / 2;
  return (
    <nav className="kit-tabbar" data-kit="tabbar" aria-label={label}>
      {items.slice(0, half).map(tab)}
      <span className="kit-add-slot"><AddButton {...add} /></span>
      {items.slice(half).map(tab)}
    </nav>
  );
}
