import test from "node:test";
import assert from "node:assert/strict";
import { BACK_ORDER, resolveBack, createBackController } from "../core/navigation.js";

test("levels are the back-layers contract's, topmost first", () => {
  assert.deepEqual(BACK_ORDER, ["picker", "dialog", "sheet", "page"]);
});

// The order of spec 3.3, written out: within a level the new (registered) layer before the old popup.
const EXPECTED = BACK_ORDER.flatMap(level => [`${level}:new`, `${level}:old`]);
let seq = 0;
const layer = name => {
  const [level, kind] = name.split(":");
  return { level, key: name, name, seq: ++seq, registered: kind === "new" };
};
// Closes everything by Back and lists what was closed, in order.
function drain(layers, view, stuck = new Set()) {
  const closed = [];
  let open = layers;
  for (let top; (top = resolveBack(open, view, stuck));) {
    closed.push(top.key);
    if (top.key === "home") view = "today";
    open = open.filter(item => item !== top);
  }
  return closed;
}

test("R9: every combination of layers closes in the order of the table, then Today, then nothing", () => {
  for (let mask = 0; mask < 1 << EXPECTED.length; mask++) {
    const names = EXPECTED.filter((_, i) => mask & (1 << i));
    // Old popups numbered after the new ones and handed over bottom first: neither list position nor seq decides.
    const layers = [...names.filter(n => n.endsWith(":new")), ...names.filter(n => n.endsWith(":old"))].map(layer).reverse();
    assert.deepEqual(drain(layers, "today"), names, `today ${mask}`);
    assert.deepEqual(drain(layers, "ledger"), [...names, "home"], `ledger ${mask}`);
    for (const refused of names) {
      assert.deepEqual(drain(layers, "ledger", new Set([refused])), [...names.filter(n => n !== refused), "home"], `${mask} without ${refused}`);
    }
  }
});

test("R9: within a level the later opened closes first", () => {
  for (const registered of [true, false]) {
    const at = (key, order) => ({ level: "sheet", key, seq: order, registered });
    assert.deepEqual(drain([at("first", 1), at("third", 3), at("second", 2)], "today"), ["third", "second", "first"]);
  }
});

// The native side as app.tauri.AppPlugin does it: with a listener Back only raises the event, without one the
// system default runs (the app leaves). register/unregister resolve later, like the real IPC round trip.
function rig(names = [], view = "today") {
  const state = { layers: [], view, refuse: new Set(), registrations: 0, failListen: 0, failRead: 0, hold: null };
  const native = new Set();
  const performed = [];
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const open = name => {
    const item = layer(name.includes(":") ? name : `${name}:old`);
    item.key = item; // one instance per opening
    item.close = async () => {
      performed.push(item.name);
      if (!state.refuse.has(item.name)) state.layers = state.layers.filter(other => other !== item);
    };
    state.layers.push(item);
    return item;
  };
  names.forEach(open);
  const controller = createBackController({
    listen: async handler => {
      await turn();
      if (state.failListen) { state.failListen--; throw new Error("no listener"); }
      state.registrations++;
      native.add(handler);
      return { unregister: async () => { await turn(); native.delete(handler); } };
    },
    read: () => {
      if (state.failRead) { state.failRead--; throw new Error("read failed"); }
      return [state.layers, state.view];
    },
    goHome: () => { performed.push("home"); state.view = "today"; },
    // `hold` keeps the controller inside its wait for a layer to go, for as long as a test wants.
    wait: () => state.hold ?? turn(),
  });
  // No awaiting inside: presses can follow each other faster than anything the page does.
  const press = () => {
    if (!native.size) return "exit";
    for (const handler of native) handler({ canGoBack: false });
    return "handled";
  };
  const idle = async () => { for (let i = 0; i < 60; i++) await turn(); };
  const sync = async () => { controller.sync(); await idle(); };
  const closeByItself = item => { state.layers = state.layers.filter(other => other !== item); };
  return { state, native, performed, controller, press, idle, sync, open, closeByItself, turn };
}

test("on Today with nothing open there is no listener: Back gets the system default", async () => {
  const r = rig();
  await r.sync();
  assert.equal(r.state.registrations, 0);
  assert.equal(r.press(), "exit");
  assert.deepEqual(r.performed, []);
});

test("before the page is ready Back gets the system default", () => {
  assert.equal(rig(["dialog"]).press(), "exit");
});

test("presses in a row close one layer each, then the listener is dropped (#107)", async () => {
  const r = rig(["sheet", "picker"], "ledger");
  await r.sync();
  assert.deepEqual([r.press(), r.press(), r.press()], ["handled", "handled", "handled"]);
  await r.idle();
  assert.deepEqual(r.performed, ["picker:old", "sheet:old", "home"]);
  assert.equal(r.native.size, 0);
  assert.equal(r.press(), "exit");
});

test("a press that arrives while a layer is closing waits its turn and the listener stays", async () => {
  const r = rig(["sheet"], "ledger");
  await r.sync();
  let release;
  r.state.hold = new Promise(resolve => { release = resolve; });
  r.state.refuse.add("sheet:old"); // it leaves when the test says so
  r.press();
  r.closeByItself(r.state.layers[0]);
  r.state.view = "today"; // nothing left to close while the first press is still being handled
  await r.sync();
  assert.equal(r.press(), "handled");
  r.state.view = "ledger";
  r.state.hold = null;
  release();
  await r.idle();
  assert.deepEqual(r.performed, ["sheet:old", "home"]);
  assert.equal(r.native.size, 0);
});

test("a press after the last layer closed but before unregister does nothing", async () => {
  const r = rig(["sheet"]);
  await r.sync();
  r.closeByItself(r.state.layers[0]); // closed by its own button
  r.controller.sync();
  assert.equal(r.press(), "handled");
  await r.idle();
  assert.deepEqual(r.performed, []);
  assert.equal(r.press(), "exit");
});

test("a layer opened while unregister is in flight gets a listener again", async () => {
  const r = rig(["sheet"]);
  await r.sync();
  r.closeByItself(r.state.layers[0]);
  r.controller.sync();
  r.open("dialog");
  r.controller.sync();
  await r.idle();
  assert.equal(r.native.size, 1);
  assert.equal(r.press(), "handled");
  await r.idle();
  assert.deepEqual(r.performed, ["dialog:old"]);
});

test("a layer that refuses to close does not pin Back: the next Back exits", async () => {
  const r = rig(["dialog"]);
  r.state.refuse.add("dialog:old");
  await r.sync();
  r.press();
  await r.idle();
  assert.equal(r.press(), "exit");
  assert.deepEqual(r.performed, ["dialog:old"], "tried once");
});

test("a refusal sticks to that instance: another layer of the same level still closes", async () => {
  const r = rig(["sheet:old", "sheet:new"], "ledger");
  r.state.refuse.add("sheet:new");
  await r.sync();
  r.press(); r.press(); r.press();
  await r.idle();
  assert.deepEqual(r.performed, ["sheet:new", "sheet:old", "home"]);
  assert.equal(r.press(), "exit");
});

test("a refused layer that closed and reopened is intercepted again", async () => {
  const r = rig(["dialog"]);
  r.state.refuse.add("dialog:old");
  await r.sync();
  r.press();
  await r.idle();
  const item = r.state.layers[0];
  r.closeByItself(item);
  await r.sync();
  r.state.refuse.clear();
  r.state.layers.push(item); // the same element opens again
  await r.sync();
  assert.equal(r.press(), "handled");
  await r.idle();
  assert.deepEqual(r.performed, ["dialog:old", "dialog:old"]);
  assert.equal(r.state.layers.length, 0);
});

test("a tab opened right after a Back to Today is still served (no 300ms window)", async () => {
  const r = rig([], "ledger");
  await r.sync();
  r.press();
  await r.turn(); // the next tap is a new task, long before 300 ms
  r.state.view = "habits";
  await r.sync(); // what the page observer does
  assert.equal(r.press(), "handled");
  await r.idle();
  assert.deepEqual(r.performed, ["home", "home"]);
});

test("a layer that takes a while to close is not counted as refusing: a second press does not leave", async () => {
  const r = rig(["sheet"]);
  const top = r.state.layers[0];
  top.close = async () => {
    r.performed.push("slow");
    void (async () => { for (let i = 0; i < 4; i++) await r.turn(); r.closeByItself(top); })();
  };
  await r.sync();
  r.press();
  await r.turn();
  await r.turn();
  assert.equal(r.press(), "handled", "still listening while it closes");
  await r.idle();
  assert.deepEqual(r.performed, ["slow"]);
  assert.equal(r.native.size, 0);
});

test("a close() whose promise never settles cannot hold Back", async () => {
  const r = rig(["sheet"], "ledger");
  const stuck = r.open("dialog");
  stuck.close = () => { r.performed.push("hung"); return new Promise(() => {}); };
  await r.sync();
  r.press(); r.press(); r.press();
  await r.idle();
  assert.deepEqual(r.performed, ["hung", "sheet:old", "home"]);
  assert.equal(r.press(), "exit");
});

test("a close() whose promise rejects counts as a refusal", async () => {
  const r = rig(["sheet", "dialog"]);
  r.state.layers[1].close = () => { r.performed.push("rejects"); return Promise.reject(new Error("save failed")); };
  await r.sync();
  r.press(); r.press();
  await r.idle();
  assert.deepEqual(r.performed, ["rejects", "sheet:old"]);
  assert.equal(r.native.size, 0);
});

test("an error while handling a press does not swallow the later ones", async () => {
  const r = rig(["sheet", "dialog"], "ledger");
  await r.sync();
  r.state.layers[1].close = () => { throw new Error("close failed"); };
  r.press(); r.press();
  await r.idle();
  assert.deepEqual(r.performed, ["sheet:old"]);
  r.state.failRead = 1;
  r.press();
  await r.idle();
  assert.equal(r.press(), "handled");
  await r.idle();
  assert.deepEqual(r.performed, ["sheet:old", "home"]);
});

test("a failed registration is retried, a limited number of times", async () => {
  const r = rig(["sheet"]);
  r.state.failListen = 2;
  await r.sync();
  assert.equal(r.native.size, 1);
  const broken = rig(["sheet"]);
  broken.state.failListen = 100;
  await broken.sync();
  assert.equal(100 - broken.state.failListen, 4);
});

test("release() drops the native listener, so a reloaded page does not inherit it", async () => {
  const r = rig([], "ledger");
  await r.sync();
  r.controller.release();
  await r.idle();
  assert.equal(r.native.size, 0);
  await r.sync();
  assert.equal(r.native.size, 0, "a released page registers nothing again");
});

test("release() while the registration is in flight drops it when it lands", async () => {
  const r = rig([], "ledger");
  r.controller.sync();
  r.controller.release();
  await r.idle();
  assert.equal(r.state.registrations, 1);
  assert.equal(r.native.size, 0);
});

test("release() while a layer is closing is not undone by the sync that follows", async () => {
  const r = rig(["sheet", "sheet"]);
  await r.sync();
  let open;
  r.state.hold = new Promise(resolve => { open = resolve; });
  r.press();
  r.controller.release();
  open();
  await r.idle();
  assert.equal(r.native.size, 0);
});
