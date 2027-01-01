// A tap as Android 9's WebView delivers it: the finger lifts, no click comes for a while, and then the system's click
// arrives with the lift's own timeStamp, on whatever is under the finger's place by then, with no pointer type (which
// react-aria takes for a screen reader's click). Made with real input, so that both events are trusted: the tap's own
// click is withheld by cancelling touchend, and the later click is the one the Enter key gives a focused button, with
// the lift's input timestamp and its key events muted.

// Init script, before any of the page's own. A busy browser may not let touchend be cancelled and click all the same:
// that click, known by the lift's timeStamp, is withheld here, so that only the late one is heard.
export function lateClicks() {
  window.__late = "";
  const held = new Set();
  window.addEventListener("pointerup", event => { if (window.__late === "hold") held.add(event.timeStamp); }, true);
  window.addEventListener("click", event => {
    if (window.__late === "mute" || !event.isTrusted || !held.has(event.timeStamp)) return;
    event.stopImmediatePropagation();
    event.preventDefault();
  }, true);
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
  // Finger down on target; the returned lift() takes it up (after moving it to `drift`, if given) and gives back the
  // system's click, still to be sent.
  const press = async target => {
    const at = await centre(target), stamp = Date.now() / 1000;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at], timestamp: stamp });
    return async drift => {
      if (drift) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [drift] });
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

// Real touches, several fingers at once. touchEnd lifts the fingers it lists (verified in Chromium; the empty list
// lifts all that are left).
export async function touches(page) {
  const cdp = await page.context().newCDPSession(page);
  const centre = async (target, id) => {
    const box = await target.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, id };
  };
  const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  return { centre, down: (...points) => send("touchStart", points), move: (...points) => send("touchMove", points), up: (...points) => send("touchEnd", points) };
}

// A screen reader's activation: a trusted click with no touch behind it and no click count (the Enter key's, with its
// key events muted as in lateClicks).
export async function readerClick(page, target) {
  const cdp = await page.context().newCDPSession(page);
  await target.evaluate(node => node.focus({ preventScroll: true }));
  await page.evaluate(() => { window.__late = "mute"; });
  for (const type of ["keyDown", "keyUp"]) {
    await cdp.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : "" });
  }
  await page.evaluate(() => { window.__late = ""; });
}
