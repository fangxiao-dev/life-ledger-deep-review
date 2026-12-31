import test from "node:test";
import assert from "node:assert/strict";
import { createAndroidBackDom, installAndroidBack } from "../ui/android-back-dom.js";
import { backLayers, onBackLayersChange, registerBackLayer } from "../ui/back-layers.js";
import { resolveBack } from "../core/navigation.js";

// The stub answers each selector with what a test put under it; the selectors themselves are checked against the
// real pages in android-nav-back.browser.test.mjs.
class El extends EventTarget {
  constructor() { super(); this.clicks = 0; this.open = true; this.inner = new Map(); }
  click() { this.clicks++; }
  close() { this.open = false; }
  querySelector(selector) { return this.inner.get(selector) ?? null; }
}
class Key extends Event { constructor(type, init) { super(type, init); this.key = init.key; } }

function makeDoc() {
  const found = new Map();
  return {
    body: { dataset: { activeView: "today" } },
    show: (selector, el = new El()) => { found.set(selector, [...(found.get(selector) || []), el]); return el; },
    hide: el => { for (const [selector, list] of found) found.set(selector, list.filter(item => item !== el)); },
    querySelectorAll: selector => found.get(selector) ?? [],
    querySelector: selector => found.get(selector)?.[0] ?? null,
  };
}
function setup() {
  const doc = makeDoc();
  const calls = { drawer: 0, views: [] };
  const dom = createAndroidBackDom({
    doc, KeyboardEventCtor: Key,
    closeDrawer: () => { calls.drawer++; },
    switchToView: view => { calls.views.push(view); },
  });
  const top = () => resolveBack(...dom.read());
  return { doc, calls, top, ...dom };
}

test("read(): nothing open, and the view", () => {
  const { read, doc } = setup();
  doc.body.dataset.activeView = "ledger";
  assert.deepEqual(read(), [[], "ledger"]);
});

test("old popups close picker → dialog → sheet → page, whatever order they were seen in", () => {
  const { doc, top, read } = setup();
  const put = selector => doc.show(selector);
  const shown = [put(".day-drawer.open"), put("#moneySheetRoot.money-open"), put("dialog[open]"), put("#moneyPickerPanel:not([hidden])")];
  assert.deepEqual(read()[0].map(layer => layer.level).sort(), ["dialog", "page", "picker", "sheet"]);
  for (const el of shown.reverse()) {
    assert.equal(top().key, el);
    doc.hide(el);
  }
  assert.equal(top(), null);
});

test("within a level the later opened closes first, also after closing and opening again", () => {
  const { doc, top, read } = setup();
  const first = doc.show("dialog[open]");
  read();
  const second = doc.show(".ledger-import-popover"); // listed after dialogs
  assert.equal(top().key, second);
  doc.hide(first);
  read();
  doc.show("dialog[open]", first);
  assert.equal(top().key, first);
});

test("a registered layer goes before an old popup of its level and is gone once unregistered", () => {
  const { doc, top } = setup();
  const old = doc.show("#moneySheetRoot.money-open");
  const closed = [];
  const off = registerBackLayer("sheet", () => closed.push("first"));
  const off2 = registerBackLayer("sheet", () => closed.push("second"));
  top().close();
  off2();
  top().close();
  off();
  assert.deepEqual(closed, ["second", "first"]);
  assert.equal(top().key, old);
  assert.deepEqual(backLayers(), []);
});

test("registering and unregistering tell the controller, once each", () => {
  let changes = 0;
  const stop = onBackLayersChange(() => changes++);
  const off = registerBackLayer("page", () => {});
  off();
  off();
  stop();
  assert.equal(changes, 2);
});

test("close(): the category picker gets an Esc that does not bubble into the page's own Esc", () => {
  const { doc, top } = setup();
  const seen = [];
  doc.show("#moneyPickerPanel:not([hidden])").addEventListener("keydown", e => seen.push([e.key, e.bubbles]));
  top().close();
  assert.deepEqual(seen, [["Escape", false]]);
});

test("close(): a dialog gets cancel first and only closes when it is not prevented", () => {
  const { doc, top } = setup();
  const voice = doc.show("dialog[open]");
  voice.addEventListener("cancel", e => e.preventDefault());
  top().close();
  assert.equal(voice.open, true, "a dialog that handles cancel itself closes itself");
  doc.hide(voice);
  const plain = doc.show("dialog[open]");
  top().close();
  assert.equal(plain.open, false);
});

test("close(): buttons, drawer and home", () => {
  for (const [selector, button] of [["#moneyIconPicker", "[data-icon-close]"], ["#moneySheetRoot.money-open", "[data-close-sheet], [data-close-cats]"], ["#moneyImportSheetRoot.money-open", "[data-close-import]"], [".ledger-import-popover", "[data-import-cancel]"], [".today-ledger-sheet.is-open", "[data-tls-close]"]]) {
    const { doc, top } = setup();
    const el = doc.show(selector), target = new El();
    el.inner.set(button, target);
    top().close();
    assert.equal(target.clicks, 1, selector);
  }
  for (const [selector, button] of [
    ["#habitsView.active #inspectorIconPickerPopover:not([hidden])", "#inspectorIconPickerTrigger"],
    ["#ledgerView.active .money-filter-pop", "#ledgerView [data-filter-close]"],
    ["#todayView.active.tc-editing", "#tcEditToggle"],
  ]) {
    const { doc, top } = setup();
    doc.show(selector);
    const target = doc.show(button);
    top().close();
    assert.equal(target.clicks, 1, selector);
  }
  const cat = setup();
  const back = cat.doc.show("#moneySheetRoot.money-open [data-cat-back]");
  cat.top().close();
  assert.equal(back.clicks, 1);
  const { doc, top, calls, goHome } = setup();
  doc.show(".day-drawer.open");
  top().close();
  goHome();
  assert.deepEqual(calls, { drawer: 1, views: ["today"] });
});

function installRig(enabled, { stored = null } = {}) {
  const doc = makeDoc();
  const listeners = [], observed = [], history = [], sent = [], native = new Map(), storage = new Map();
  if (stored) storage.set("life-ledger-android-back-channel", stored);
  let next = 100;
  class Channel { constructor(onmessage) { this.id = ++next; this.onmessage = onmessage; } }
  const invoke = async (command, args) => {
    sent.push([command, args.channelId ?? args.handler.id]);
    if (command === "plugin:app|register_listener") native.set(args.handler.id, args.handler);
    if (command === "plugin:app|remove_listener") native.delete(args.channelId);
  };
  const win = {
    KeyboardEvent: Key,
    addEventListener: type => listeners.push(type),
    requestAnimationFrame: cb => cb(),
    __TAURI__: { core: { invoke, Channel } },
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    history: { pushState: s => history.push(s), back() {} },
  };
  let mutate;
  class MO { constructor(callback) { mutate = callback; observed.push("created"); } observe(target, opts) { observed.push(opts); } }
  const switchToView = view => { doc.body.dataset.activeView = view; };
  const install = () => installAndroidBack({ enabled, doc, win, closeDrawer() {}, switchToView, MutationObserverCtor: MO });
  return { doc, install, win, native, sent, storage, listeners, observed, history, mutate: () => mutate([]) };
}
const settled = () => new Promise(resolve => setImmediate(resolve));

test("installAndroidBack: not enabled, nothing is installed", async () => {
  const r = installRig(undefined);
  r.doc.show("dialog[open]");
  assert.equal(r.install(), null);
  await settled();
  assert.deepEqual([r.listeners, r.observed, r.sent], [[], [], []]);
});

test("installAndroidBack: listens through the app plugin, never through history", async () => {
  const r = installRig(true);
  r.doc.body.dataset.activeView = "ledger";
  r.install();
  await settled();
  const [id] = r.native.keys();
  assert.deepEqual(r.sent, [["plugin:app|register_listener", id]]);
  assert.equal(r.storage.get("life-ledger-android-back-channel"), String(id));
  r.native.get(id).onmessage({ canGoBack: false });
  await settled();
  await settled();
  assert.equal(r.doc.body.dataset.activeView, "today");
  assert.equal(r.native.size, 0);
  assert.deepEqual(r.history, []);
  assert.deepEqual(r.listeners, ["pagehide"]);
  const opts = r.observed[1];
  assert.ok(opts.childList && opts.attributeFilter.includes("hidden") && opts.attributeFilter.includes("data-active-view"));
});

test("installAndroidBack: a listener left by the page before the reload is taken down first", async () => {
  const r = installRig(true, { stored: "42" });
  r.install();
  await settled();
  assert.deepEqual(r.sent, [["plugin:app|remove_listener", 42]]);
});

test("installAndroidBack: a popup appearing in the page, or a new layer, registers the listener", async () => {
  const r = installRig(true);
  r.install();
  await settled();
  assert.equal(r.native.size, 0);
  const dialog = r.doc.show("dialog[open]");
  r.mutate();
  await settled();
  assert.equal(r.native.size, 1);
  r.doc.hide(dialog);
  r.mutate();
  await settled();
  assert.equal(r.native.size, 0);
  const off = registerBackLayer("sheet", () => {});
  await settled();
  assert.equal(r.native.size, 1);
  off();
  await settled();
  assert.equal(r.native.size, 0);
});

test("installAndroidBack: a new layer is listened for at once, a removal and a popup wait for the frame", async () => {
  const r = installRig(true);
  const frames = [];
  r.win.requestAnimationFrame = callback => frames.push(callback);
  r.install();
  await settled();
  const first = registerBackLayer("sheet", () => {});
  assert.equal(r.native.size, 1, "within the task that registered it");
  await settled();
  first();
  const second = registerBackLayer("sheet", () => {}); // one layer handing over to another
  await settled();
  for (const frame of frames.splice(0)) frame();
  await settled();
  assert.deepEqual([r.native.size, r.sent.length], [1, 1], "never taken down in between");
  second();
  await settled();
  assert.equal(r.native.size, 1, "not before the frame");
  for (const frame of frames.splice(0)) frame();
  await settled();
  assert.equal(r.native.size, 0);
});

test("installAndroidBack: the hook for a replaced Activity is there exactly while the page listens", async () => {
  const r = installRig(true);
  r.install();
  await settled();
  assert.equal(r.win.lifeLedgerBack, undefined);
  r.doc.body.dataset.activeView = "ledger";
  r.mutate();
  await settled();
  assert.equal(typeof r.win.lifeLedgerBack, "function");
  r.win.lifeLedgerBack(); // what ShellPlugin.kt runs on a Back press
  await settled();
  await settled();
  assert.equal(r.doc.body.dataset.activeView, "today");
  assert.equal(r.win.lifeLedgerBack, undefined);
});
