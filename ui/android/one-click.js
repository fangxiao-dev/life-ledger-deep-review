// One touch, one click. react-aria's usePress clicks the pressed element itself when the browser's click has not come
// 80 ms after the finger lifted (iOS and Android send none after a long press). The WebView of Android 9 sends it
// 150-450 ms late, so one tap arrived twice: typing 5 gave 55. That late click is the browser's own and carries the
// timeStamp of its pointerup (its pointerId differs). When the library has already clicked for that pointerup, it is
// dropped here, in the capture phase on the window, before anyone hears it.

export function oneClickPerTouch(target) {
  let lifts = []; // the last pointerups still without their click, oldest first: {stamp, path, clicked}
  target.addEventListener("pointerup", event => {
    if (event.isTrusted) lifts = [...lifts.slice(-9), { stamp: event.timeStamp, path: event.composedPath(), clicked: false }];
  }, true);
  target.addEventListener("click", event => {
    if (!event.isTrusted) {
      // The library's stand-in, on the element that was pressed: it is the click of the oldest lift on it.
      const lift = lifts.find(item => !item.clicked && item.path.includes(event.target));
      if (lift) lift.clicked = true;
      return;
    }
    const at = lifts.findIndex(item => item.stamp === event.timeStamp);
    if (at < 0) return; // no touch behind it: a screen reader, the keyboard
    const [lift] = lifts.splice(at, 1);
    if (!lift.clicked) return;
    event.stopImmediatePropagation();
    event.preventDefault();
  }, true);
}
