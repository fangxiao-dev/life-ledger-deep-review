// Controlled bottom sheet: React Aria traps focus, returns it to the trigger and closes on Escape or outside press.
// The handle and title are the drag zone; tapping the handle also closes.
// Anything shown over the Android entry panel needs the class kit-scrim, or a physical keyboard types into the amount.
import React, { useEffect, useLayoutEffect, useRef } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { animate as play } from "motion/mini";
import { motionTravelDisabled } from "../motion.js";
import { MOTION, animate, easeOf, haptic } from "./motion.js";
import { useBackLayer } from "../back-layers.js";
import "./android.css";

const SLOP = 4; // px of travel before a press on the handle counts as a drag

// Runs before React Aria looks for running animations, so it waits for the exit before unmounting.
function SheetBody({ exiting, onClose, title, closeLabel, children }) {
  const body = useRef(null);
  const drag = useRef(null);
  const dragged = useRef(false);
  const sheet = () => body.current.closest(".kit-sheet");

  const running = useRef([]);
  const stop = () => running.current.splice(0).forEach(animation => animation.cancel());

  useLayoutEffect(() => {
    const node = sheet();
    const phase = exiting ? "exit" : "enter";
    // An exit starts where the sheet is (Motion stops what was running and keeps that position). An entrance,
    // also a reopening, must not keep an offset left by a drag or an unfinished exit.
    if (!exiting) {
      stop();
      node.style.transform = "";
    }
    const reduced = motionTravelDisabled();
    const { duration, easing } = MOTION.sheet[phase][0];
    running.current.push(...animate(node, "sheet", phase), play(node.parentElement, { opacity: exiting ? 0 : [0, 1] },
      { duration: (reduced ? 150 : duration) / 1000, ease: reduced ? "linear" : easeOf(easing) }));
  }, [exiting]);

  const springBack = node => {
    const from = node.style.transform;
    node.style.transform = "";
    if (!from || motionTravelDisabled()) return;
    const { duration, easing } = MOTION.sheet.enter[0];
    const spring = play(node, { transform: [from, "none"] }, { duration: duration / 1000, ease: easeOf(easing) });
    spring.then(() => { node.style.transform = ""; });
    running.current.push(spring);
  };

  // Listens on the window: React Aria releases the touch pointer capture, so later events land on other elements.
  const down = event => {
    if (event.button !== 0 || drag.current) return;
    dragged.current = false;
    const pull = { id: event.pointerId, y: event.clientY, dy: 0 };
    const moveTo = move => {
      if (move.pointerId !== pull.id || !body.current) return;
      pull.dy = Math.max(0, move.clientY - pull.y);
      if (pull.dy > SLOP && !dragged.current) {
        dragged.current = true;
        stop(); // a running entrance would override the finger
      }
      if (dragged.current && !motionTravelDisabled()) sheet().style.transform = `translateY(${pull.dy}px)`;
    };
    const up = end => {
      if (end.pointerId !== pull.id) return;
      drag.current?.();
      if (!dragged.current || !body.current) return;
      haptic(MOTION.sheet.haptic.snap);
      const close = end.type === "pointerup" && pull.dy > sheet().offsetHeight / 2;
      // Spring back first: if the caller lets the sheet close, the exit takes over from where it is now;
      // if the caller keeps it open, it is already on its way home.
      springBack(sheet());
      if (close) onClose();
    };
    const listeners = [["pointermove", moveTo], ["pointerup", up], ["pointercancel", up]];
    listeners.forEach(([type, listener]) => addEventListener(type, listener));
    drag.current = () => {
      drag.current = null;
      listeners.forEach(([type, listener]) => removeEventListener(type, listener));
    };
  };
  useEffect(() => () => drag.current?.(), []);

  return (
    <div ref={body}>
      <Dialog className="kit-sheet-body">
        {/* Capture phase: the handle button stops pointer events from bubbling. */}
        <div className="kit-grab" onPointerDownCapture={down}>
          {/* The sheet follows the finger, so a drag also ends as a press on the handle: ignore that one. */}
          <Button className="kit-handle" aria-label={closeLabel}
            onPress={event => { if (!dragged.current || event.pointerType === "keyboard" || event.pointerType === "virtual") onClose(); }}>
            <span />
          </Button>
          <Heading slot="title" className="kit-title">{title}</Heading>
        </div>
        {children}
      </Dialog>
    </div>
  );
}

// level: the Back layer; a picker opened over a panel passes "picker". className is added to the panel.
export function BottomSheet({ open, onOpenChange, level = "sheet", className, ...content }) {
  useBackLayer(level, open, () => onOpenChange(false)); // Android system Back
  return (
    <ModalOverlay className="kit-scrim kit-scrim-sheet" isOpen={open} onOpenChange={onOpenChange} isDismissable>
      <Modal className={className ? `kit-sheet ${className}` : "kit-sheet"} data-kit="sheet">
        {({ isExiting }) => <SheetBody {...content} exiting={isExiting} onClose={() => onOpenChange(false)} />}
      </Modal>
    </ModalOverlay>
  );
}
