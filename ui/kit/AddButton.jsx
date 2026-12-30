import React from "react";
import { Button } from "react-aria-components";
import { MOTION, haptic } from "./motion.js";
import "./android.css";

export function AddButton({ label, onPress }) {
  return (
    <Button className="kit-add" data-kit="add" aria-label={label} onPress={event => { haptic(MOTION.capture.haptic.behind); onPress?.(event); }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </Button>
  );
}
