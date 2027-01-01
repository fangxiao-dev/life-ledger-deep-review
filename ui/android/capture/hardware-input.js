// A physical keyboard and paste for the amount. The amount has no text field, so that the system keyboard stays down;
// these stand in for typing into one. They work while this panel is the top layer, outside a text field, wherever the
// focus is: a pressed button may be gone and the focus left on the page for a moment. A picker or dialog over the
// panel, also one still opening or leaving, takes them away.
import { useEffect, useRef } from "react";

const TEXT_FIELD = "textarea, select, input:not([type=checkbox]), [contenteditable]:not([contenteditable='false'])";
// Enter on one of these belongs to it.
const PRESSABLE = "button, a[href], input, [role=button], [role=tab]";

// form: a ref to an element inside the panel. onKey gets the key names of pressKey.
export function useHardwareInput(form, handlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    // The focused element when its input is the amount's, else null.
    const target = () => {
      const node = document.activeElement || document.body;
      const scrim = form.current?.closest(".kit-scrim");
      const top = scrim && !scrim.hasAttribute("data-exiting") && document.querySelectorAll(".kit-scrim, dialog[open]").length === 1;
      return latest.current.enabled && top && !node.matches(TEXT_FIELD) ? node : null;
    };
    const keydown = event => {
      const node = target();
      if (!node || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.key === "Enter") {
        if (node.matches(PRESSABLE) || event.repeat) return;
        latest.current.onEnter();
      } else if (event.key === "Backspace" || /^[0-9.,+-]$/.test(event.key)) {
        latest.current.onKey(event.key === "Backspace" ? "back" : event.key);
      } else return;
      event.preventDefault();
    };
    const paste = event => {
      if (!target()) return;
      event.preventDefault();
      latest.current.onPaste(event.clipboardData.getData("text/plain"));
    };
    // Capture: the focused control must not swallow the key first.
    document.addEventListener("keydown", keydown, true);
    document.addEventListener("paste", paste, true);
    return () => {
      document.removeEventListener("keydown", keydown, true);
      document.removeEventListener("paste", paste, true);
    };
  }, [form]);
}
