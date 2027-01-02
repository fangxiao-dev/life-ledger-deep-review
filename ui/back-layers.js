// Layers that new screens open (contract back-layers). The Android back controller (ui/android-back-dom.js) reads
// them next to the old pages' own popups; in the other editions nothing reads this.
import { useEffect, useRef } from "react";

const layers = new Set();
const listeners = new Set();
let opened = 0;
// added: a layer was registered, so Back has to count from now on. A removal can wait for the next frame.
const changed = added => listeners.forEach(listener => listener(added));

// level: "picker" (also menus) | "dialog" | "sheet" (also lightboxes) | "page". Register when the layer opens and
// call the returned function as soon as it starts to leave, not after its animation.
export function registerBackLayer(level, close) {
  const layer = { level, close, registered: true, seq: ++opened };
  layer.key = layer;
  layers.add(layer);
  changed(true);
  return () => { if (layers.delete(layer)) changed(); };
}

export const backLayers = () => [...layers];
export function onBackLayersChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// For a component that is told whether it is open. One registration per opening, so a refusal sticks to it.
export function useBackLayer(level, open, close) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => (open ? registerBackLayer(level, () => latest.current?.()) : undefined), [level, open]);
}
