// A day's photos: add, remove, focus point, fill or whole. Controlled: value is the list shown here
// ([{id, url, x, y, fit}]), onChange gets one change at a time and the caller applies it, for new and stored photos:
//   {type:"add", file} | {type:"remove", id} | {type:"focus", id, x, y} | {type:"fit", id, fit:"cover"|"contain"}
// It compresses and saves nothing and picks no date.
// savedCount: photos of that day not listed in value; with value they stop adding at MAX_PER_DAY.
// addLimit: how many value may hold. compact: one capsule (screen 04) instead of thumbnails.
// busy, error: status text from the caller; with onRetry the error offers a retry.
import React, { useEffect, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { BottomSheet } from "../../kit/BottomSheet.jsx";
import { ConfirmDialog } from "../../kit/ConfirmDialog.jsx";
import { MAX_PER_DAY } from "../../photo-media.js";
import "./mood.css";

const STEP = 5; // percent per arrow key
const clamp = n => Math.min(100, Math.max(0, Math.round(n)));
const at = photo => ({ x: photo.x ?? 50, y: photo.y ?? 50 });
const styleOf = (photo, point = at(photo)) => ({ objectPosition: `${point.x}% ${point.y}%`, objectFit: photo.fit === "contain" ? "contain" : "cover" });
const ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="9" cy="10" r="1.5" /><path d="M21 16l-5-5-6 6" /></svg>;

// The frame whose picture follows the finger; reports once, when the finger lifts.
function FocusFrame({ photo, label, onFocus, isDisabled }) {
  const [dragged, setDragged] = useState(null);
  const start = useRef(null);
  const latest = useRef(null); // the point under the finger; state may not have rendered yet when it lifts
  const point = dragged || at(photo);
  const down = event => {
    if (isDisabled || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = { cx: event.clientX, cy: event.clientY, ...at(photo) };
    latest.current = null;
  };
  const move = event => {
    const from = start.current;
    if (!from) return;
    const box = event.currentTarget.getBoundingClientRect();
    // Dragging right shows more of the left side, like moving the photo under the frame.
    latest.current = { x: clamp(from.x - (event.clientX - from.cx) / box.width * 100), y: clamp(from.y - (event.clientY - from.cy) / box.height * 100) };
    setDragged(latest.current);
  };
  const up = event => {
    const from = start.current;
    const to = latest.current;
    start.current = latest.current = null;
    setDragged(null);
    if (event.type === "pointerup" && from && to && (to.x !== from.x || to.y !== from.y)) onFocus(to);
  };
  const key = event => {
    const step = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[event.key];
    if (!step || isDisabled) return;
    event.preventDefault();
    onFocus({ x: clamp(point.x + step[0]), y: clamp(point.y + step[1]) });
  };
  return (
    <button type="button" className="ll-photo-frame" aria-label={label} data-x={point.x} data-y={point.y}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>
      <img src={photo.url} alt="" draggable="false" style={styleOf(photo, point)} />
    </button>
  );
}

export function PhotoControl({ value, onChange, labels, savedCount = 0, addLimit = MAX_PER_DAY, compact = false, busy = "", error = "", onRetry, isDisabled = false }) {
  const input = useRef(null);
  const [openId, setOpenId] = useState("");
  const [removing, setRemoving] = useState(false);
  const photo = value.find(item => item.id === openId);
  useEffect(() => { if (openId && !photo) { setOpenId(""); setRemoving(false); } }, [openId, photo]);
  const dayFull = value.length + savedCount >= MAX_PER_DAY;
  const full = dayFull || value.length >= addLimit;
  const off = isDisabled || Boolean(busy);
  const picked = event => {
    const file = event.target.files?.[0];
    event.target.value = ""; // the same file again after a failure
    if (file) onChange({ type: "add", file });
  };
  return (
    <div className="ll-photos">
      <div className="ll-photo-row">
        {value.map((item, i) => (
          <Button key={item.id} className={compact ? "ll-photo-chip ll-photo-attached" : "ll-photo-thumb"} isDisabled={isDisabled}
            aria-label={labels.edit(i + 1)} onPress={() => setOpenId(item.id)}>
            <img src={item.url} alt="" style={styleOf(item)} />
            {compact && <span>{labels.attached(value.length)}</span>}
          </Button>))}
        {!(compact && value.length >= addLimit) && (
          <Button className="ll-photo-chip ll-photo-add" isDisabled={off || full} onPress={() => input.current.click()}>
            {ICON}<span>{labels.add}</span>
          </Button>)}
        <input ref={input} type="file" accept="image/*" hidden onChange={picked} />
      </div>
      {dayFull && <p className="ll-photo-note">{labels.dayFull}</p>}
      {!dayFull && compact && savedCount > 0 && <p className="ll-photo-note">{labels.saved(savedCount)}</p>}
      <p className="ll-photo-note" role="status" hidden={!busy}>{busy}</p>
      {error && (
        <div className="ll-photo-error" role="alert">
          <span>{error}</span>
          {onRetry && <Button className="ll-mood-link" isDisabled={off} onPress={onRetry}>{labels.retry}</Button>}
        </div>)}
      {/* Back takes a picker before a dialog: under its own question this sheet counts as a sheet, so Back cancels that. */}
      <BottomSheet level={removing ? "sheet" : "picker"} className="ll-mood-sub" open={Boolean(photo)} onOpenChange={next => { if (!next) setOpenId(""); }}
        title={labels.sheetTitle} closeLabel={labels.close}>
        {photo && <>
          <FocusFrame photo={photo} label={labels.focus} isDisabled={off} onFocus={point => onChange({ type: "focus", id: photo.id, ...point })} />
          <p className="ll-mood-help">{labels.focusHint}</p>
          <div className="ll-photo-actions">
            <Button className="ll-photo-chip" data-action="fit" isDisabled={off}
              onPress={() => onChange({ type: "fit", id: photo.id, fit: photo.fit === "contain" ? "cover" : "contain" })}>
              {photo.fit === "contain" ? labels.fill : labels.whole}
            </Button>
            <Button className="ll-photo-chip ll-photo-remove" data-action="remove" isDisabled={off} onPress={() => setRemoving(true)}>{labels.remove}</Button>
          </div>
          <Button className="ll-mood-primary" onPress={() => setOpenId("")}>{labels.done}</Button>
        </>}
      </BottomSheet>
      <ConfirmDialog open={removing} title={labels.remove} body={labels.confirmRemove} confirm={labels.remove} cancel={labels.cancel}
        onCancel={() => setRemoving(false)} onConfirm={() => { setRemoving(false); setOpenId(""); onChange({ type: "remove", id: openId }); }} />
    </div>
  );
}
