// The page side of the native shell (contract native-shell): haptics, ringer mode, safe-area insets, the system
// bars' icons and the clipboard's text. Without the bridge, or when it fails, haptics and the icons do nothing, the ringer mode is "unknown" and no inset
// variable is set, so the style sheets fall back to env().
import { setHaptics } from "../kit/motion.js";

const MODES = ["normal", "vibrate", "silent", "dnd"];
const SIDES = ["top", "right", "bottom", "left", "keyboard"];
// --mobile-nav-safe-bottom is the variable the old pages already use (public/pages-858.css).
const VARIABLES = { top: "--ll-safe-top", right: "--ll-safe-right", bottom: "--mobile-nav-safe-bottom", left: "--ll-safe-left" };
const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

// async, so that a missing bridge is a rejection like any other failure.
const invoke = async (command, args) => globalThis.__TAURI__.core.invoke(command, args);

export const haptic = type => invoke("android_haptic", { kind: type }).catch(() => {});

export const ringerMode = () => invoke("android_ringer_mode").then(
  result => ({ mode: MODES.includes(result?.mode) ? result.mode : "unknown" }),
  () => ({ mode: "unknown" }),
);

// The status and navigation bar icons follow the app's theme, which may differ from the system's.
export const systemBars = dark => invoke("android_system_bars", { dark }).catch(() => {});

// The clipboard's plain text, "" when there is none or it cannot be read. Call it only when the user asks to paste.
export const clipboardText = () => invoke("android_clipboard_text").then(
  result => (typeof result?.text === "string" ? result.text : ""),
  () => "",
);

// Calls listener with {top, right, bottom, left, keyboard} in CSS pixels, once at start and on each change.
// Returns a function that stops it.
export function onInsets(listener) {
  let live = true, pushed = false;
  const take = value => {
    if (live && SIDES.every(side => Number.isFinite(value?.[side]) && value[side] >= 0)) listener(value);
  };
  const onPush = event => { pushed = true; take(event.detail); };
  window.addEventListener("life-ledger-insets", onPush);
  // A push that arrives first is newer than the answer to this question.
  invoke("android_insets").then(value => { if (!pushed) take(value); }, () => {});
  return () => { live = false; window.removeEventListener("life-ledger-insets", onPush); };
}

export function startNative() {
  setHaptics(haptic);
  const root = document.documentElement;
  const paintBars = () => systemBars(root.dataset.theme === "dark");
  paintBars();
  new MutationObserver(paintBars).observe(root, { attributeFilter: ["data-theme"] });
  let keyboardOpen = false;
  const reveal = () => requestAnimationFrame(() => {
    const field = document.activeElement;
    // "center" keeps it clear of bars fixed to the edges of the shrunken page.
    if (keyboardOpen && field?.matches?.(EDITABLE)) field.scrollIntoView({ block: "center", inline: "nearest" });
  });
  onInsets(insets => {
    for (const [side, name] of Object.entries(VARIABLES)) root.style.setProperty(name, `${insets[side]}px`);
    const opened = insets.keyboard > 0;
    root.classList.toggle("ll-keyboard-open", opened);
    const changed = opened !== keyboardOpen;
    keyboardOpen = opened;
    if (changed && opened) reveal();
  });
  // The page may shrink only after the inset arrived.
  window.addEventListener("resize", () => { if (keyboardOpen) reveal(); });
}
