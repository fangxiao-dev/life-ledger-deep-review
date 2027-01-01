// The capture panel: a tall sheet with its three sections. Controlled, like its contents. The money form is here;
// the mood section is passed as children by a later ticket; "focus" opens the focus timer instead of a section.
import React from "react";
import { BottomSheet } from "../../kit/BottomSheet.jsx";
import { Segmented } from "../shared/Segmented.jsx";
import { MoneyEntry } from "./MoneyEntry.jsx";
import { moneyText } from "./money-text.js";
import "./capture.css";

export function CaptureSheet({ open, onOpenChange, segment = "money", locked = false, onSegment, onFocusTimer, children, lang = "zh", ...money }) {
  const t = moneyText[lang] || moneyText.en;
  // Screen 06 shows no title; screen readers still get one.
  return (
    <BottomSheet className="ll-money-sheet" open={open} onOpenChange={onOpenChange} title={<span className="ll-sr">{t.title}</span>} closeLabel={t.close}>
      <Segmented wide manual locked={locked} label={t.segmentLabel} value={segment} onChange={key => (key === "focus" ? onFocusTimer() : onSegment(key))}
        items={["mood", "money", "focus"].map(key => ({ key, label: t.segments[key] }))} />
      {segment === "money" ? <MoneyEntry lang={lang} {...money} /> : children}
    </BottomSheet>
  );
}
