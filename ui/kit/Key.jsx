// One keypad key. The keypad layout and arithmetic belong to the caller.
import React, { useRef } from "react";
import { Button } from "react-aria-components";
import { runMotion } from "./motion.js";
import "./android.css";

// variant: "digit" | "op" | "confirm"; label is required when children is only an icon or symbol.
export function Key({ variant = "digit", label, onPress, isDisabled, children, ...rest }) {
  const ref = useRef(null);
  // A confirm key only reports the tap; the caller sends MOTION.keypad.commitHaptic once the entry is saved.
  const press = event => { runMotion(ref.current, "keypad"); onPress?.(event); };
  return (
    <Button {...rest} ref={ref} className={`kit-key kit-key-${variant}`} data-kit="key" aria-label={label} isDisabled={isDisabled} onPress={press}>
      {children}
    </Button>
  );
}
