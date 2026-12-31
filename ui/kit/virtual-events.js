// How a screen reader's activation looks in the events it sends, as react-aria tells them apart (its
// utils/isVirtualEvent, which the package exports only as private). Used by ./Key.jsx and ui/android/one-click.js.
const android = () => /Android/i.test(globalThis.navigator?.userAgent || "");

/** A pointerdown no finger or mouse made: TalkBack sends one before its click. */
export const isVirtualPointer = event => (android()
  ? event.width === 1 && event.height === 1 && event.pressure === 0 && event.detail === 0 && event.pointerType === "mouse"
  : event.width === 0 && event.height === 0);

/** A click that is an activation of its own: a screen reader, a keyboard, the program. */
export const isVirtualClick = event => {
  if (event.pointerType === "" && event.isTrusted) return true;
  if (android() && event.pointerType) return event.buttons === 1; // TalkBack's detail differs between listeners
  return event.detail === 0 && !event.pointerType;
};
