// Motion and haptics of SPEC-v2.1 section e, as data. Row 8 (predictive back preview) is not part of 1.0.
const SPATIAL = "cubic-bezier(0.38, 1.21, 0.22, 1)";
const FAST_SPATIAL = "cubic-bezier(0.42, 1.67, 0.21, 0.9)";
const SLOW_SPATIAL = "cubic-bezier(0.39, 1.29, 0.35, 0.98)";
const EFFECTS = "cubic-bezier(0.34, 0.8, 0.34, 1)";
const FAST_EFFECTS = "cubic-bezier(0.31, 0.94, 0.34, 1)";
const REDUCED_MS = 150;

const track = (duration, easing, ...frames) => ({ duration, easing, frames });
const move = (transform, opacity) => (opacity === undefined ? { transform } : { transform, opacity });

// Each phase is a list of tracks; a track with one frame animates from there to the element's own style
// (enter) or from the element's current style to it (exit).
export const MOTION = {
  capture: { haptic: "CONTEXT_CLICK", enter: [track(500, SPATIAL, move("scale(0.96)"))] },
  habit: { haptic: "CONFIRM", hold: 160, enter: [track(350, FAST_SPATIAL, move("scale(0.88)"), move("scale(1.06)"), move("scale(1)"))] },
  tab: { haptic: "CLOCK_TICK", enter: [track(350, FAST_SPATIAL, move("scaleX(0.4)")), track(150, FAST_EFFECTS, { opacity: 0 })] },
  // The sheet's haptic belongs to its snap points, not to opening or closing.
  sheet: { haptic: "TEXT_HANDLE_MOVE", enter: [track(500, SPATIAL, move("translateY(100%)"))], exit: [track(240, EFFECTS, move("translateY(100%)"))] },
  keypad: {
    haptic: "KEYBOARD_TAP", commitHaptic: "CONFIRM",
    enter: [track(120, FAST_EFFECTS, move("scale(1)"), move("scale(0.92)"), move("scale(1)"))],
    digit: [track(260, FAST_SPATIAL, move("translateY(10px)"))],
  },
  list: {
    haptic: "REJECT", undoHaptic: "CLOCK_TICK",
    enter: [track(420, SPATIAL, move("translateY(-100%)", 0))],
    exit: [track(220, EFFECTS, { clipPath: "inset(0 0 100% 0)", opacity: 0 })],
  },
  push: { haptic: null, enter: [track(380, SPATIAL, move("translateX(28px)", 0))] },
  // The haptic is for a tap that skips the splash; leaving on its own is silent.
  splash: {
    haptic: "CLOCK_TICK", hold: 2500,
    enter: [track(650, SLOW_SPATIAL, move("scale(1.04)"))],
    text: [track(650, SLOW_SPATIAL, move("translateY(14px)"))],
    exit: [track(320, EFFECTS, move("translateY(-10px)", 0))],
  },
};

export const reducedMotion = () => document.documentElement.classList.contains("motion-reduced")
  || matchMedia("(prefers-reduced-motion: reduce)").matches;

// Web Animations, not CSS: the app's reduced-motion rules switch every CSS animation off with !important.
export function animate(element, name, phase = "enter") {
  if (!element?.animate) return [];
  const exit = phase === "exit";
  const tracks = reducedMotion()
    ? [track(REDUCED_MS, "linear", { opacity: 0 })]
    : MOTION[name][phase];
  return tracks.map(({ duration, easing, frames }) => {
    const keyframes = frames.length > 1 ? frames : [{ ...frames[0], offset: exit ? 1 : 0 }];
    return element.animate(keyframes, { duration, easing, fill: exit ? "forwards" : "none" });
  });
}

// The native bridge is injected by the Android shell; without one, or when it fails, nothing happens.
let bridge = null;
export function setHaptics(send) { bridge = send; }
export function haptic(type) {
  if (!type || !bridge) return;
  try { Promise.resolve(bridge(type)).catch(() => {}); } catch { /* feedback only */ }
}

export function runMotion(element, name, phase) {
  haptic(MOTION[name].haptic);
  return animate(element, name, phase);
}
