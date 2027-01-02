// The capture panel: a tall sheet with its three sections. Controlled, like its contents: the mood section takes
// `mood` (MoodEntry's props), the money form the rest; "focus" opens the focus timer instead of a section.
import React, { useEffect, useLayoutEffect, useRef } from "react";
import { BottomSheet } from "../../kit/BottomSheet.jsx";
import { isVirtualPointer } from "../../kit/virtual-events.js";
import { Segmented } from "../shared/Segmented.jsx";
import { MoneyEntry } from "./MoneyEntry.jsx";
import { MoodEntry } from "./MoodEntry.jsx";
import { moneyText } from "./money-text.js";
import { moodText } from "./mood-text.js";
import "./capture.css";

export function CaptureSheet({ open, onOpenChange, segment = "money", locked = false, onSegment, onBlockedSwitch, onFocusTimer, mood, lang = "zh", ...money }) {
  const t = moneyText[lang] || moneyText.en;
  // The switch is drawn inside each section, so it is a new one after switching, and the sheet's first button would
  // take the focus, where Enter closes the panel. After a touch the focus goes to the panel itself, so that Enter on a
  // keyboard saves; otherwise back to the tab chosen. The events of the switch say which: a field typed in before the
  // touch still looks like keyboard focus.
  const refocus = useRef(null);
  const touched = useRef(false);
  const switchEvents = {
    onPointerDownCapture: event => { touched.current = !isVirtualPointer(event.nativeEvent); },
    onKeyDownCapture: () => { touched.current = false; },
  };
  // Before the frame is shown: a key pressed in between would reach no panel.
  useLayoutEffect(() => {
    const to = refocus.current;
    refocus.current = null;
    if (!to) return;
    if (to.panel) document.querySelector(".ll-money-sheet [role=dialog]")?.focus({ focusVisible: false });
    else document.querySelector(`.ll-money-sheet .ll-segmented-wide [data-key="${segment}"]`)?.focus(to);
  }, [segment]);
  // A locked switch is inert and gets no events: a tap where it is lands on the panel, and is told by its place.
  useEffect(() => {
    if (!onBlockedSwitch) return undefined;
    const tap = event => {
      const box = document.querySelector(".ll-money-sheet .ll-segmented-wide")?.getBoundingClientRect();
      if (box && event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom) onBlockedSwitch();
    };
    document.addEventListener("click", tap, true);
    return () => document.removeEventListener("click", tap, true);
  }, [onBlockedSwitch]);
  const choose = key => {
    if (key === "focus") return onFocusTimer();
    refocus.current = { panel: touched.current, focusVisible: Boolean(document.activeElement?.matches(":focus-visible")) };
    onSegment(key);
  };
  const switcher = <Segmented wide manual boxProps={switchEvents} locked={locked} label={t.segmentLabel} value={segment} onChange={choose}
    items={["mood", "money", "focus"].map(key => ({ key, label: t.segments[key] }))} />;
  // Screens 04 and 06 show no sheet title; screen readers still get one.
  const title = segment === "mood" ? (moodText[lang] || moodText.en).title : t.title;
  return (
    <BottomSheet className="ll-money-sheet" open={open} onOpenChange={onOpenChange} title={<span className="ll-sr">{title}</span>} closeLabel={t.close}>
      {segment === "money" ? <>{switcher}<MoneyEntry lang={lang} {...money} /></> : <MoodEntry lang={lang} {...mood} switcher={switcher} />}
    </BottomSheet>
  );
}
