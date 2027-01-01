// Input made by hand for the touch tests: several fingers at once, and a screen reader's activation.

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

// A screen reader's activation: a trusted click with no touch behind it and no click count. It is the one the Enter key
// gives a focused button, with the key events muted; muteKeys is the init script that can mute them, before any of the
// page's own.
export function muteKeys() {
  for (const type of ["keydown", "keypress", "keyup"]) {
    window.addEventListener(type, event => { if (window.__mute) event.stopImmediatePropagation(); }, true);
  }
}

export async function readerClick(page, target) {
  const cdp = await page.context().newCDPSession(page);
  await target.evaluate(node => node.focus({ preventScroll: true }));
  await page.evaluate(() => { window.__mute = true; });
  for (const type of ["keyDown", "keyUp"]) {
    await cdp.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : "" });
  }
  await page.evaluate(() => { window.__mute = false; });
}
