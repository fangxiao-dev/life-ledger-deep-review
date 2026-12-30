// Controlled bottom sheet: React Aria traps focus, returns it to the trigger and closes on Escape or outside press.
// The handle and title are the drag zone; tapping the handle also closes.
import React, { useEffect, useLayoutEffect, useRef } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { MOTION, animate, haptic, reducedMotion } from "./motion.js";
import "./android.css";

const SLOP = 4; // px of travel before a press on the handle counts as a drag

// Runs before React Aria looks for running animations, so it waits for the exit before unmounting.
function SheetBody({ exiting, onClose, title, closeLabel, children }) {
  const body = useRef(null);
  const drag = useRef(null);
  const dragged = useRef(false);
  const sheet = () => body.current.closest(".kit-sheet");

  useLayoutEffect(() => {
    const scrim = sheet().parentElement;
    const phase = exiting ? "exit" : "enter";
    const running = animate(sheet(), "sheet", phase);
    const { duration, easing } = MOTION.sheet[phase][0];
    running.push(scrim.animate([{ opacity: 0, offset: exiting ? 1 : 0 }],
      { duration: reducedMotion() ? 150 : duration, easing: reducedMotion() ? "linear" : easing, fill: exiting ? "forwards" : "none" }));
    // An interrupted exit (reopened) must not stay at its filled end.
    return () => running.forEach(animation => animation.cancel());
  }, [exiting]);

  // Listens on the window: React Aria releases the touch pointer capture, so later events land on other elements.
  const down = event => {
    if (event.button !== 0 || drag.current) return;
    dragged.current = false;
    const pull = { id: event.pointerId, y: event.clientY, dy: 0 };
    const moveTo = move => {
      if (move.pointerId !== pull.id || !body.current) return;
      pull.dy = Math.max(0, move.clientY - pull.y);
      if (pull.dy > SLOP) dragged.current = true;
      if (dragged.current && !reducedMotion()) sheet().style.transform = `translateY(${pull.dy}px)`;
    };
    const up = end => {
      if (end.pointerId !== pull.id) return;
      drag.current?.();
      if (!dragged.current || !body.current) return;
      const node = sheet();
      haptic(MOTION.sheet.haptic);
      // More than half way down closes; anything less springs back.
      if (end.type === "pointerup" && pull.dy > node.offsetHeight / 2) return onClose();
      const from = node.style.transform;
      node.style.transform = "";
      if (reducedMotion()) return;
      const { duration, easing } = MOTION.sheet.enter[0];
      node.animate([{ transform: from, offset: 0 }], { duration, easing });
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

export function BottomSheet({ open, onOpenChange, ...content }) {
  return (
    <ModalOverlay className="kit-scrim kit-scrim-sheet" isOpen={open} onOpenChange={onOpenChange} isDismissable>
      <Modal className="kit-sheet" data-kit="sheet">
        {({ isExiting }) => <SheetBody {...content} exiting={isExiting} onClose={() => onOpenChange(false)} />}
      </Modal>
    </ModalOverlay>
  );
}
