// Controlled bottom sheet: React Aria traps focus, returns it to the trigger and closes on Escape or outside press.
// Drag and motion come in a later batch; until then the handle is the visible way to close.
import React from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import "./android.css";

export function BottomSheet({ open, onOpenChange, title, closeLabel, children }) {
  return (
    <ModalOverlay className="kit-scrim kit-scrim-sheet" isOpen={open} onOpenChange={onOpenChange} isDismissable>
      <Modal className="kit-sheet" data-kit="sheet">
        <Dialog className="kit-sheet-body">
          <Button className="kit-handle" slot="close" aria-label={closeLabel}><span /></Button>
          <Heading slot="title" className="kit-title">{title}</Heading>
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
