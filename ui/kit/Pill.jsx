// Capsule. With `selected` it is a controlled toggle that reports the next value; without, a plain action.
import React from "react";
import { Button, ToggleButton } from "react-aria-components";
import "./android.css";

export function Pill({ selected, onChange, onPress, icon, label, isDisabled, children }) {
  const shared = { className: "kit-pill", "data-kit": "pill", "aria-label": label, isDisabled };
  const body = <>{icon && <span className="kit-pill-icon" aria-hidden="true">{icon}</span>}<span>{children}</span></>;
  return selected === undefined
    ? <Button {...shared} onPress={onPress}>{body}</Button>
    : <ToggleButton {...shared} isSelected={selected} onChange={onChange}>{body}</ToggleButton>;
}
