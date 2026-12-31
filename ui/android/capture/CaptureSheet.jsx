// The capture panel: a tall sheet holding the money form. Controlled, like its contents. With `segment` it shows
// the three-section switch; the other two sections are passed as children by later tickets.
import React from "react";
import { BottomSheet } from "../../kit/BottomSheet.jsx";
import { Segmented } from "../shared/Segmented.jsx";
import { MoneyEntry } from "./MoneyEntry.jsx";
import { moneyText } from "./money-text.js";
import "./capture.css";

export function CaptureSheet({ open, onOpenChange, segment, onSegment, children, lang = "zh", ...money }) {
  const t = moneyText[lang] || moneyText.en;
  // Screen 06 shows no title; screen readers still get one.
  return (
    <BottomSheet className="ll-money-sheet" open={open} onOpenChange={onOpenChange} title={<span className="ll-sr">{t.title}</span>} closeLabel={t.close}>
      {segment && <Segmented wide label={t.segmentLabel} value={segment} onChange={onSegment}
        items={["mood", "money", "focus"].map(key => ({ key, label: t.segments[key] }))} />}
      {!segment || segment === "money" ? <MoneyEntry lang={lang} {...money} /> : children}
    </BottomSheet>
  );
}
