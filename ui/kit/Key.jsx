// One keypad key. The keypad layout and arithmetic belong to the caller.
import React, { useRef } from "react";
import { Button } from "react-aria-components";
import { runMotion } from "./motion.js";
import { isVirtualClick, isVirtualPointer } from "./virtual-events.js";
import "./android.css";

// variant: "digit" | "op" | "confirm"; label is required when children is only an icon or symbol.
// onPress acts on release, so that a slip can still be taken back: the confirm key. A confirm key only reports the tap;
// the caller sends MOTION.keypad.commitHaptic once the entry is saved.
// onType acts as the finger goes down: the calculator's keys, so that one touch is one character however fast, also
// when two thumbs overlap (the library would merge two lifts within 80 ms). Sliding off takes nothing back, as on the
// system keyboard. These keys are plain buttons, not React Aria's: it does not start a press on a key that still waits
// for the click of its last one, and a quick second tap would be lost.
export function Key({ variant = "digit", label, onPress, onType, isDisabled, children, ...rest }) {
  const ref = useRef(null);
  // React hands a disabled button its pointer events all the same.
  const act = handler => {
    if (isDisabled) return;
    runMotion(ref.current, "keypad");
    handler?.();
  };
  const shared = { ...rest, ref, className: `kit-key kit-key-${variant}`, "data-kit": "key", "aria-label": label };
  if (!onType) return <Button {...shared} isDisabled={isDisabled} onPress={event => act(() => onPress?.(event))}>{children}</Button>;
  return (
    // data-acts-on-press: this key's pressed look is :active (ui/kit/android.css), it gets no data-pressed.
    <button {...shared} type="button" disabled={isDisabled} data-disabled={isDisabled || undefined} data-acts-on-press=""
      onPointerDown={event => { if (event.button === 0 && !isVirtualPointer(event.nativeEvent)) act(onType); }}
      // A finger's click is not a virtual one, so it types nothing more: its press has. The others are a keyboard, a
      // screen reader, the program.
      onClick={event => { if (isVirtualClick(event.nativeEvent)) act(onType); }}
      onKeyDown={event => { if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault(); }}>
      {children}
    </button>
  );
}
