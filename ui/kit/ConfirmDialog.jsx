// Every text comes from the caller. Focus starts on cancel; Escape and an outside press count as cancel.
// Confirming does not close by itself: the caller sets open=false once the action succeeded.
import React from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import "./android.css";
import { useBackLayer } from "../back-layers.js";

export function ConfirmDialog({ open, title, body, confirm, cancel, onConfirm, onCancel }) {
  useBackLayer("dialog", open, onCancel); // Android system Back cancels
  return (
    <ModalOverlay className="kit-scrim kit-scrim-dialog" isOpen={open} onOpenChange={next => { if (!next) onCancel(); }} isDismissable>
      <Modal className="kit-confirm" data-kit="confirm">
        <Dialog className="kit-confirm-body" role="alertdialog">
          <Heading slot="title" className="kit-title">{title}</Heading>
          <p className="kit-confirm-text">{body}</p>
          <div className="kit-confirm-actions">
            <Button className="kit-action" data-kit="cancel" autoFocus onPress={onCancel}>{cancel}</Button>
            <Button className="kit-action kit-action-confirm" data-kit="ok" onPress={onConfirm}>{confirm}</Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
