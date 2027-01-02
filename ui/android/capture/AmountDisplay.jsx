// The amount. It is no text field, so that the system keyboard stays down; a long press offers what a field's menu
// would: "Paste". The clipboard is read only when that is tapped.
import React, { useRef, useState } from "react";
import { mergeProps, useLongPress, usePress } from "react-aria";
import { Button } from "react-aria-components";
import { useBackLayer } from "../../back-layers.js";
import "./capture.css";

export function AmountDisplay({ symbol, shown, empty, numberRef, t, disabled, readClipboard, onPaste }) {
  const [offered, setOffered] = useState(false);
  const button = useRef(null);
  const offer = () => { if (!disabled && readClipboard) setOffered(true); };
  const close = () => setOffered(false);
  useBackLayer("picker", offered, close);
  const { longPressProps } = useLongPress({ isDisabled: disabled || !readClipboard, accessibilityDescription: t.pasteHint, onLongPress: offer });
  // A screen reader or a keyboard activates the button instead of holding it.
  const { pressProps } = usePress({ onPressStart: close, onPress: event => { if (event.pointerType === "keyboard" || event.pointerType === "virtual") offer(); } });
  const paste = async () => {
    close();
    button.current.focus({ preventScroll: true });
    onPaste(await readClipboard());
  };
  return (
    <>
      <button type="button" ref={button} data-money-amount="" className="ll-money-amount-button" aria-label={`${t.amount} ${symbol} ${shown}`} {...mergeProps(pressProps, longPressProps)}>
        <output className="ll-money-amount">
          <span className="ll-money-symbol" aria-hidden="true">{symbol}</span>
          <span ref={numberRef} className="ll-money-number" data-empty={empty ? "" : undefined}>{shown}</span>
          <span className="ll-money-cursor" aria-hidden="true" />
        </output>
      </button>
      {/* Gone as soon as anything else takes the focus. Not the amount itself: lifting the finger after a long press
          sends a late mouse event that puts the focus back there. Escape closes only this, not the panel. */}
      {offered && !disabled && (
        <Button data-money-paste="" className="ll-money-paste" autoFocus onPress={paste} onBlur={event => { if (event.relatedTarget !== button.current) close(); }}
          onKeyDown={event => { if (event.key === "Escape") close(); else event.continuePropagation(); }}>{t.paste}</Button>
      )}
    </>
  );
}
