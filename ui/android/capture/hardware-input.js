// A physical keyboard and paste for the amount. The amount has no text field, so that the system keyboard stays down;
// these stand in for typing into one. They work only while the focus is in this panel and outside a text field: a
// picker or dialog over the panel holds the focus itself.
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
      const node = document.activeElement;
      const panel = form.current?.closest("[role=dialog]");
      return latest.current.enabled && panel?.contains(node) && !node.matches(TEXT_FIELD) ? node : null;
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
