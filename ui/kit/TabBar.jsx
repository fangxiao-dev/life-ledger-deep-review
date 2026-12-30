// Bottom bar: destinations split evenly around the "+" button. Positioning belongs to the shell.
import React, { useLayoutEffect, useRef } from "react";
import { Button } from "react-aria-components";
import { AddButton } from "./AddButton.jsx";
import { MOTION, animate, haptic } from "./motion.js";
import "./android.css";

// items: [{ key, label, icon }] (an even number); add: { label, onPress }.
export function TabBar({ label, items, selected, onSelect, add }) {
  const nav = useRef(null);
  const shown = useRef(selected);
  useLayoutEffect(() => {
    if (shown.current === selected) return;
    shown.current = selected;
    animate(nav.current.querySelector("[aria-current=page] .kit-tab-pill"), "tab");
  }, [selected]);
  const select = key => {
    if (key !== selected) haptic(MOTION.tab.haptic.enter);
    onSelect(key);
  };
  const tab = item => (
    <Button key={item.key} className="kit-tab" data-kit="tab" aria-current={item.key === selected ? "page" : undefined}
      onPress={() => select(item.key)}>
      <span className="kit-tab-icon" aria-hidden="true"><span className="kit-tab-pill" />{item.icon}</span>
      <span className="kit-tab-label">{item.label}</span>
    </Button>
  );
  const half = items.length / 2;
  return (
    <nav ref={nav} className="kit-tabbar" data-kit="tabbar" aria-label={label}>
      {items.slice(0, half).map(tab)}
      <span className="kit-add-slot"><AddButton {...add} /></span>
      {items.slice(half).map(tab)}
    </nav>
  );
}
