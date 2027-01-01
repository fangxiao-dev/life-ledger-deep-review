// The guard of ui/android/one-click.js against hand-made trusted events, which a browser test cannot make: which click
// it drops, and that a screen reader's activation is never one of them, even when it shares its release's timeStamp.
import assert from "node:assert/strict";
import test from "node:test";
import { oneClickPerTouch } from "../ui/android/one-click.js";

Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "Linux; Android 13" } });

// A button (acting: one that types on press) and the window the guard listens on.
function page({ acting = false } = {}) {
  const heard = {};
  const button = { closest: () => button, hasAttribute: () => acting, getBoundingClientRect: () => ({ left: 0, right: 10, top: 0, bottom: 10 }) };
  oneClickPerTouch({ addEventListener: (type, run) => { (heard[type] ||= []).push(run); } });
  const send = (type, event) => {
    let dropped = false;
    const full = { isTrusted: true, pointerId: 1, clientX: 5, clientY: 5, width: 20, height: 20, pressure: 0.5, detail: 0, pointerType: "touch",
      target: button, composedPath: () => [button], preventDefault() {}, stopImmediatePropagation() { dropped = true; }, ...event };
    for (const run of heard[type] || []) run(full);
    return dropped;
  };
  return { send };
}
const TALKBACK = { pointerType: "mouse", width: 1, height: 1, pressure: 0 };

for (const acting of [false, true]) {
  test(`TalkBack's click is never dropped on ${acting ? "a typing key" : "a button"}, whatever its timeStamp`, () => {
    for (const stamp of [100, 101]) {
      const { send } = page({ acting });
      send("pointerdown", { ...TALKBACK, timeStamp: 100 });
      send("pointerup", { ...TALKBACK, timeStamp: 100 });
      assert.equal(send("click", { ...TALKBACK, buttons: 1, detail: 1, timeStamp: stamp }), false);
    }
  });
}

test("a typing key's own click is dropped; another control's only after the library has clicked for the touch", () => {
  const touch = (at, stamp) => { at.send("pointerdown", { timeStamp: stamp - 50 }); at.send("pointerup", { timeStamp: stamp }); };
  const key = page({ acting: true });
  touch(key, 100);
  assert.equal(key.send("click", { timeStamp: 100 }), true);
  const button = page();
  touch(button, 100);
  assert.equal(button.send("click", { timeStamp: 100 }), false, "the browser's prompt click is the press's");
  touch(button, 200);
  button.send("click", { isTrusted: false, timeStamp: 280 });
  assert.equal(button.send("click", { timeStamp: 200 }), true);
  assert.equal(button.send("click", { timeStamp: 500 }), false, "no touch behind it");
});
