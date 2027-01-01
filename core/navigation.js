// Page navigation rules shared by every edition: the user's page order (Settings → page order) and which
// pages get a phone tab. Pure functions over the saved order; no DOM.
export const NAV_ORDER_KEY = "life-ledger-nav-order";

export function readSavedOrder(storage) {
  try {
    const saved = JSON.parse(storage.getItem(NAV_ORDER_KEY) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

// Saved order filtered to known pages; Money joins after Timeline and Insights after Money when an older
// saved order lacks them; any other missing page goes last. Insights exists only in the hosted edition.
export function navOrder(saved, pages, hosted) {
  let order = saved.filter(id => pages.includes(id));
  if (!order.length) order = [...pages];
  if (!order.includes("ledger")) {
    const timeline = order.indexOf("timeline");
    order.splice(timeline >= 0 ? timeline + 1 : order.length, 0, "ledger");
  }
  if (!order.includes("insights")) {
    const ledger = order.indexOf("ledger"), timeline = order.indexOf("timeline");
    order.splice(ledger >= 0 ? ledger : timeline >= 0 ? timeline + 1 : order.length, 0, "insights");
  }
  for (const id of pages) if (!order.includes(id)) order.push(id);
  return hosted ? order : order.filter(id => id !== "insights");
}

// Phone tab bar (HIG/Material: at most 5 tabs): the first four of the user's order, the rest behind "More".
// Without a saved order the phone shows the platform's `defaults`.
export function phoneTabs(saved, order, defaults = order) { // a page from an older cache passes none
  return (saved.length ? order : defaults).filter(id => order.includes(id)).slice(0, 4);
}

export function move(order, id, step) {
  const from = order.indexOf(id), to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return order;
  const next = [...order];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

// Android system Back. Tauri's app plugin raises `back-button` instead of leaving the app only while the page
// holds a listener (app.tauri.AppPlugin), so the page listens exactly while there is a layer to close. One press
// closes one layer: picker or menu → dialog → sheet or lightbox → second-level page → a tab other than Today
// goes to Today. Nothing left: no listener, and the next Back gets the system default.
export const BACK_ORDER = ["picker", "dialog", "sheet", "page"];
const HOME = { key: "home" };

// A layer is one open instance: { level, key, seq, registered, close() }. `key` tells instances apart, `seq` grows
// with the opening order, `registered` marks the layers of new screens (the others are the old pages' popups).
// Top level first; within a level registered ones first, then the later opened. `stuck`: keys of instances that
// ignored a close; they are skipped so Back never gets pinned to them.
export function resolveBack(layers, view, stuck = new Set()) {
  const rank = layer => BACK_ORDER.indexOf(layer.level);
  const [top] = layers.filter(layer => !stuck.has(layer.key))
    .sort((a, b) => rank(a) - rank(b) || Boolean(b.registered) - Boolean(a.registered) || b.seq - a.seq);
  return top ?? (view && view !== "today" && !stuck.has(HOME.key) ? HOME : null);
}

// `listen(handler)` registers the native listener and resolves to { unregister() }; `read()` returns [layers, view];
// call sync() whenever layers may have changed. Presses that arrive while a layer is closing are counted and handled
// one at a time, and the listener stays up until they are done. close() only asks a layer to close and what it
// returns is not waited for, so a promise that never settles cannot hold Back: a layer still open after six waits
// (300ms) refused and is stuck.
export function createBackController({ listen, read, goHome, wait = (ms = 50) => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const stuck = new Set();
  let listener = null, updating = false, released = false, pending = 0;
  const openIn = (layers, view, key) => (key === HOME.key ? Boolean(view) && view !== "today" : layers.some(layer => layer.key === key));
  const isOpen = key => openIn(...read(), key);
  const wanted = () => {
    if (released) return false;
    const [layers, view] = read();
    for (const key of stuck) if (!openIn(layers, view, key)) stuck.delete(key);
    return pending > 0 || resolveBack(layers, view, stuck) !== null;
  };
  // Registering is asynchronous: one update at a time, re-reading the layers after each step.
  const sync = async () => {
    if (updating) return;
    updating = true;
    let failures = 0;
    try {
      while (wanted() !== Boolean(listener)) {
        try {
          if (listener) {
            await listener.unregister();
            listener = null;
          } else {
            const added = await listen(onBack);
            if (released) await added.unregister(); else listener = added;
          }
        } catch (error) {
          console.warn("Android Back listener", error);
          if (++failures > 3) break; // the next sync() tries again
          await wait(500 * failures);
        }
      }
    } finally {
      updating = false;
    }
  };
  const onBack = async () => {
    if (pending++) return; // the running loop takes it
    while (pending) {
      let layer;
      try {
        layer = resolveBack(...read(), stuck);
        if (!layer) continue; // pressed after the last layer closed, before unregister() landed
        const result = layer === HOME ? goHome() : layer.close();
        Promise.resolve(result).catch(error => console.warn("Android Back", error));
        for (let i = 0; i < 6 && isOpen(layer.key); i++) await wait();
        if (isOpen(layer.key)) stuck.add(layer.key);
      } catch (error) {
        console.warn("Android Back", error);
        if (layer) stuck.add(layer.key);
      } finally {
        pending--;
      }
    }
    await sync();
  };
  // The native listener outlives the page, so a reload must drop it or it would swallow every later Back.
  const release = () => {
    released = true;
    Promise.resolve(listener?.unregister()).catch(() => {});
    listener = null;
  };
  return { sync, release };
}
