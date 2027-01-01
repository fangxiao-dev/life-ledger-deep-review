// One touch, one click. react-aria's usePress clicks the pressed element itself when the browser's click has not come
// 80 ms after the finger lifted (iOS and Android send none after a long press). The WebView of Android 9 sends it
// 150-450 ms late, so one tap arrived twice. That late click is the browser's own and carries the timeStamp of its
// pointerup (its pointerId differs). When the library has already clicked for that pointerup, it is dropped here, in
// the capture phase on the window, before anyone hears it.
//
// Only a touch that goes down and up on the same control waits for its click. A key that types as the finger goes down
// (data-acts-on-press, ui/kit/Key.jsx) has nothing left to do with its touch's click, late or not: always dropped.

import { isVirtualPointer } from "../kit/virtual-events.js";

const controlOf = node => node?.closest?.("button, a[href], input, label, [role]") || node;

export function oneClickPerTouch(target) {
  const downs = new Map(); // pointerId -> {control it went down on, where that was then}
  let lifts = []; // the last touches still without their click, oldest first: {stamp, control, path, clicked}
  target.addEventListener("pointerdown", event => {
    // A screen reader's simulated press is no touch: nothing waits for its click, which is the activation itself.
    if (!event.isTrusted || isVirtualPointer(event)) return;
    const control = controlOf(event.target);
    downs.set(event.pointerId, { control, box: control.getBoundingClientRect?.() });
    // What an earlier touch here never got, it never gets.
    lifts = lifts.filter(lift => lift.clicked || lift.control !== control);
  }, true);
  target.addEventListener("pointerup", event => {
    const { control, box } = downs.get(event.pointerId) || {};
    downs.delete(event.pointerId);
    if (!event.isTrusted || !box) return;
    // A key that has typed loses nothing by having its click dropped, and the browser may click a tap that drifted off
    // it (it goes by where the finger came down). Anything else: by the place, as it was at the press (a pressed
    // control may shrink under the finger), since a finger that slid away and lifted elsewhere is no press.
    const clicked = Boolean(control.hasAttribute?.("data-acts-on-press"));
    const { clientX: x, clientY: y } = event;
    if (!clicked && (x < box.left || x > box.right || y < box.top || y > box.bottom)) return;
    lifts = [...lifts.slice(-9), { stamp: event.timeStamp, control, path: event.composedPath(), clicked }];
  }, true);
  target.addEventListener("pointercancel", event => downs.delete(event.pointerId), true);
  target.addEventListener("click", event => {
    if (!event.isTrusted) {
      // The library's stand-in, on the element that was pressed: it is the click of the oldest lift on it.
      const lift = lifts.find(item => !item.clicked && item.path.includes(event.target));
      if (lift) lift.clicked = true;
      return;
    }
    const at = lifts.findIndex(lift => lift.stamp === event.timeStamp);
    if (at < 0) return; // no touch behind it: a screen reader, the keyboard
    const [lift] = lifts.splice(at, 1);
    if (!lift.clicked) return;
    event.stopImmediatePropagation();
    event.preventDefault();
  }, true);
}
