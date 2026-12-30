// One keypad key. The keypad layout and arithmetic belong to the caller.
import React from "react";
import { Button } from "react-aria-components";
import "./android.css";

// variant: "digit" | "op" | "confirm"; label is required when children is only an icon or symbol.
export function Key({ variant = "digit", label, onPress, isDisabled, children }) {
  return (
    <Button className={`kit-key kit-key-${variant}`} data-kit="key" aria-label={label} isDisabled={isDisabled} onPress={onPress}>
      {children}
    </Button>
  );
}
