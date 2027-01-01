// App-wide single-key shortcuts ("M" opens the money ledger quick entry), ignored while typing or in a dialog.

import { switchToView } from "./boot.js";
import { focusQuickEntry } from "./ledger-ui.jsx";
function isGenericTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (target.getAttribute("type") || "text").toLowerCase();
    return type !== "button" && type !== "submit" && type !== "reset" && type !== "checkbox" && type !== "radio";
  }
  return false;
}

function shouldIgnoreGlobalKeyboardShortcut() {
  if (__LL_ANDROID__ && document.querySelector(".kit-sheet")) return true; // the Android panels
  if (document.querySelector("dialog[open], .day-drawer.open")) return true;
  if (document.querySelector(".ledger-edit-popover, .ledger-recurring-popover, .ledger-import-popover")) return true;
  // Money sheets and Today's quick ledger sheet are open layers too (M4-14, M5-30).
  if (document.querySelector("#moneySheetRoot.money-open, #moneyImportSheetRoot.money-open, .today-ledger-sheet.is-open")) return true;
  return false;
}

let globalKeyboardShortcutBound = false;

export function bindGlobalKeyboardShortcuts() {
  if (globalKeyboardShortcutBound) return;
  globalKeyboardShortcutBound = true;
  document.addEventListener("keydown", event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (shouldIgnoreGlobalKeyboardShortcut()) return;
    if ((event.key === "m" || event.key === "M") && !isGenericTypingTarget(event.target)) {
      event.preventDefault();
      if (__LL_ANDROID__) return void focusQuickEntry(); // the panel opens over the current page
      switchToView("ledger");
      requestAnimationFrame(() => requestAnimationFrame(() => focusQuickEntry()));
    }
  });
}

