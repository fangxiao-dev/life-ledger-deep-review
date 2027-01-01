// DOM side of Android Back (issue #90): which layers are open, and how to close one. Kept free of page imports
// (the drawer and view switcher are injected) so tests can run it against a small document stub.
import { createBackController } from "../core/navigation.js";
import { backLayers, onBackLayersChange } from "./back-layers.js";

// The popups of the old pages: [level, selector, close(element)]. New screens register theirs (back-layers.js),
// the React Aria pieces in ui/kit by themselves.
function legacyLayers({ doc, closeDrawer, KeyboardEventCtor }) {
  // Not bubbling: the element's own handler closes it, and the page's other Escape handlers stay out of it.
  const escape = el => el.dispatchEvent(new KeyboardEventCtor("keydown", { key: "Escape" }));
  const press = selector => () => doc.querySelector(selector)?.click();
  const within = selector => el => el.querySelector(selector)?.click();
  // Like Esc: a dialog with its own cancel handling (voice) gets to run it.
  const cancel = el => { if (el.dispatchEvent(new Event("cancel", { cancelable: true }))) el.close(); };
  return [
    ["picker", "#moneyPickerPanel:not([hidden])", escape],
    ["picker", "#moneyIconPicker", within("[data-icon-close]")],
    ["picker", "#habitsView.active #inspectorIconPickerPopover:not([hidden])", press("#inspectorIconPickerTrigger")],
    ["dialog", "dialog[open]", cancel],
    ["dialog", ".ledger-import-popover", within("[data-import-cancel]")],
    // The sheets' backdrops, not Escape: not every Money sheet listens for it (the recurring one does not).
    ["sheet", "#moneyImportSheetRoot.money-open", within("[data-close-import]")],
    ["sheet", "#moneySheetRoot.money-open", within("[data-close-sheet], [data-close-cats]")],
    ["sheet", "#moneySheetRoot.money-open [data-cat-back]", el => el.click()], // category editor → list
    ["sheet", ".today-ledger-sheet.is-open", within("[data-tls-close]")],
    ["page", ".day-drawer.open", () => closeDrawer()],
    // Part of the Money page, so anything opened over it goes first.
    ["page", "#ledgerView.active .money-filter-pop", press("#ledgerView [data-filter-close]")],
    ["page", "#todayView.active.tc-editing", press("#tcEditToggle")], // card edit mode
  ];
}

export function createAndroidBackDom({ doc, closeDrawer, switchToView, KeyboardEventCtor = globalThis.KeyboardEvent }) {
  const legacy = legacyLayers({ doc, closeDrawer, KeyboardEventCtor });
  // Opening order of the old popups: the first read that sees one numbers it. Two seen at once keep list order.
  const seen = new Map();
  let opened = 0;
  const read = () => {
    const found = new Map();
    for (const [level, selector, close] of legacy) {
      for (const el of doc.querySelectorAll(selector)) {
        if (!seen.has(el)) seen.set(el, ++opened);
        found.set(el, { level, key: el, seq: seen.get(el), close: () => close(el) });
      }
    }
    for (const el of seen.keys()) if (!found.has(el)) seen.delete(el);
    return [[...backLayers(), ...found.values()], doc.body.dataset.activeView];
  };
  return { read, goHome: () => switchToView("today") };
}

// window.__TAURI__.app.onBackButtonPress with the channel id in hand before the registration is sent, so that a
// page reloaded while it is in flight can still take the old listener down.
const CHANNEL_KEY = "life-ledger-android-back-channel";
// win.lifeLedgerBack is there while the page listens: ShellPlugin.kt calls it on an Activity the system put in place
// of the first one, where Tauri's own Back callback is missing.
function nativeBack(win) {
  const { invoke, Channel } = win.__TAURI__.core;
  const storage = win.sessionStorage;
  const remove = channelId => invoke("plugin:app|remove_listener", { event: "back-button", channelId });
  const stale = Number(storage.getItem(CHANNEL_KEY));
  if (stale) Promise.resolve(remove(stale)).catch(() => {});
  return async handler => {
    const channel = new Channel(handler);
    storage.setItem(CHANNEL_KEY, String(channel.id));
    const args = { event: "back-button", handler: channel };
    // Both spellings, as Tauri's addPluginListener does.
    await invoke("plugin:app|register_listener", args).catch(() => invoke("plugin:app|registerListener", args));
    win.lifeLedgerBack = handler;
    return { unregister: async () => { delete win.lifeLedgerBack; await remove(channel.id); } };
  };
}

// Installs nothing unless `enabled` (the Android app). Returns the controller, or null when not installed.
export function installAndroidBack({ enabled, doc, win, closeDrawer, switchToView, MutationObserverCtor = globalThis.MutationObserver, raf = cb => win.requestAnimationFrame(cb) }) {
  if (!enabled) return null;
  const { read, goHome } = createAndroidBackDom({ doc, closeDrawer, switchToView, KeyboardEventCtor: win.KeyboardEvent });
  const controller = createBackController({ listen: nativeBack(win), read, goHome });
  win.addEventListener("pagehide", controller.release);
  let queued = false;
  const changed = () => {
    if (queued) return;
    queued = true;
    raf(() => { queued = false; controller.sync(); });
  };
  // A new layer is listened for at once: Back can be pressed before the next frame. Removals and the old popups wait
  // for it, so that one layer handing over to another does not drop the listener in between.
  onBackLayersChange(added => (added ? controller.sync() : changed()));
  new MutationObserverCtor(changed)
    .observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "open", "hidden", "data-active-view"] });
  controller.sync();
  return controller;
}
