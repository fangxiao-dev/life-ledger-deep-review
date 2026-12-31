// A tap as Android 9's WebView delivers it: the finger lifts, no click comes for a while, and then the system's click
// arrives with the lift's own timeStamp, on whatever is under the finger's place by then, with no pointer type (which
// react-aria takes for a screen reader's click). Made with real input, so that both events are trusted: the tap's own
// click is withheld by cancelling touchend, and the later click is the one the Enter key gives a focused button, with
// the lift's input timestamp and its key events muted.

// Init script, before any of the page's own.
export function lateClicks() {
  window.__late = "";
  for (const type of ["touchend", "keydown", "keypress", "keyup"]) {
    window.addEventListener(type, event => {
      if (window.__late === "mute") event.stopImmediatePropagation();
      else if (window.__late === "hold" && type === "touchend") event.preventDefault();
    }, { capture: true, passive: false });
  }
}

export async function fingers(page) {
  const cdp = await page.context().newCDPSession(page);
  const set = value => page.evaluate(v => { window.__late = v; }, value);
  const centre = async target => {
    const box = await target.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  // Finger down on target; the returned lift() takes it up and gives back the system's click, still to be sent.
  const press = async target => {
    const at = await centre(target), stamp = Date.now() / 1000;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at], timestamp: stamp });
    return async () => {
      const lifted = Date.now() / 1000;
      await set("hold");
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: lifted });
      await set("");
      return async () => {
        await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).closest("button").focus({ preventScroll: true }), at);
        await set("mute");
        for (const type of ["keyDown", "keyUp"]) {
          await cdp.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : "", timestamp: lifted });
        }
        await set("");
      };
    };
  };
  return {
    press,
    /** Down and up; the result sends the system's click. */
    tap: async target => (await press(target))(),
  };
}
