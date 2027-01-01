// The capture panel: a tall sheet with its three sections. Controlled, like its contents: the mood section takes
// `mood` (MoodEntry's props), the money form the rest; "focus" opens the focus timer instead of a section.
import React, { useEffect, useRef } from "react";
import { BottomSheet } from "../../kit/BottomSheet.jsx";
import { Segmented } from "../shared/Segmented.jsx";
import { MoneyEntry } from "./MoneyEntry.jsx";
import { MoodEntry } from "./MoodEntry.jsx";
import { moneyText } from "./money-text.js";
import { moodText } from "./mood-text.js";
import "./capture.css";

export function CaptureSheet({ open, onOpenChange, segment = "money", locked = false, onSegment, onFocusTimer, mood, lang = "zh", ...money }) {
  const t = moneyText[lang] || moneyText.en;
  // The switch is drawn inside each section, so it is a new one after switching: the focus goes back to the tab
  // pressed, not to the sheet's first button, where Enter would close the panel. The ring only for a keyboard.
  const refocus = useRef(null);
  useEffect(() => {
    if (refocus.current) document.querySelector(`.ll-money-sheet .ll-segmented-wide [data-key="${segment}"]`)?.focus(refocus.current);
    refocus.current = null;
  }, [segment]);
  const choose = key => {
    if (key === "focus") return onFocusTimer();
    refocus.current = { focusVisible: Boolean(document.activeElement?.matches(":focus-visible")) };
    onSegment(key);
  };
  const switcher = <Segmented wide manual locked={locked} label={t.segmentLabel} value={segment} onChange={choose}
    items={["mood", "money", "focus"].map(key => ({ key, label: t.segments[key] }))} />;
  // Screens 04 and 06 show no sheet title; screen readers still get one.
  const title = segment === "mood" ? (moodText[lang] || moodText.en).title : t.title;
  return (
    <BottomSheet className="ll-money-sheet" open={open} onOpenChange={onOpenChange} title={<span className="ll-sr">{title}</span>} closeLabel={t.close}>
      {segment === "money" ? <>{switcher}<MoneyEntry lang={lang} {...money} /></> : <MoodEntry lang={lang} {...mood} switcher={switcher} />}
    </BottomSheet>
  );
}
