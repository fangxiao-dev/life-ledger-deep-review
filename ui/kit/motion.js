// Motion and haptics of SPEC-v2.1 section e, as data. Row 8 (predictive back preview) is not part of 1.0.
// Played by Motion's Web Animations player: the app's reduced-motion rules switch every CSS animation off.
import { animate as play } from "motion/mini";
import { motionTravelDisabled } from "../motion.js";

const SPATIAL = "cubic-bezier(0.38, 1.21, 0.22, 1)";
const FAST_SPATIAL = "cubic-bezier(0.42, 1.67, 0.21, 0.9)";
const SLOW_SPATIAL = "cubic-bezier(0.39, 1.29, 0.35, 0.98)";
const EFFECTS = "cubic-bezier(0.34, 0.8, 0.34, 1)";
const FAST_EFFECTS = "cubic-bezier(0.31, 0.94, 0.34, 1)";
const REDUCED_MS = 150;

const track = (duration, easing, ...frames) => ({ duration, easing, frames });
const move = (transform, opacity) => (opacity === undefined ? { transform } : { transform, opacity });

const listIn = [track(420, SPATIAL, move("translateY(-100%)", 0))];
const splashOut = [track(320, EFFECTS, move("translateY(-10px)", 0))];

// Each motion has named phases (lists of tracks) and the haptic of each phase that has one. A track with one
// frame animates from there to the element's own style, or, in a TOWARDS phase, from the current style to it.
export const MOTION = {
  // The page behind the capture panel shrinks and rounds off; the panel itself opens as a sheet.
  capture: { behind: [track(500, SPATIAL, { transform: "scale(0.96)", borderRadius: "20px" })], haptic: { behind: "CONTEXT_CLICK" } },
  habit: { hold: 160, enter: [track(350, FAST_SPATIAL, move("scale(0.88)"), move("scale(1.06)"), move("scale(1)"))], haptic: { enter: "CONFIRM" } },
  tab: { enter: [track(350, FAST_SPATIAL, move("scaleX(0.4)")), track(150, FAST_EFFECTS, { opacity: 0 })], haptic: { enter: "CLOCK_TICK" } },
  // The sheet's haptic belongs to its snap points, not to opening or closing.
  sheet: {
    enter: [track(500, SPATIAL, move("translateY(100%)"))], exit: [track(240, EFFECTS, move("translateY(100%)"))],
    haptic: { snap: "TEXT_HANDLE_MOVE" },
  },
  keypad: {
    enter: [track(120, FAST_EFFECTS, move("scale(1)"), move("scale(0.92)"), move("scale(1)"))],
    digit: [track(260, FAST_SPATIAL, move("translateY(10px)"))],
    haptic: { enter: "KEYBOARD_TAP", commit: "CONFIRM" },
  },
  list: {
    enter: listIn, exit: [track(220, EFFECTS, { clipPath: "inset(0 0 100% 0)", opacity: 0 })], undo: listIn,
    haptic: { exit: "REJECT", undo: "CLOCK_TICK" },
  },
  push: { enter: [track(380, SPATIAL, move("translateX(28px)", 0))], haptic: {} },
  // Only a tap that skips the splash is felt; entering and leaving on its own are silent.
  splash: {
    hold: 2500,
    enter: [track(650, SLOW_SPATIAL, move("scale(1.04)"))],
    text: [track(650, SLOW_SPATIAL, move("translateY(14px)"))],
    exit: splashOut, skip: splashOut,
    haptic: { skip: "CLOCK_TICK" },
  },
};

const TOWARDS = new Set(["behind", "exit", "skip"]);
const REST = { transform: "none", opacity: 1 };
export const easeOf = easing => (easing === "linear" ? easing : easing.match(/[\d.]+/g).map(Number));

// What last moved each element away, so that bringing it back (enter, undo) can take all of it back.
const departures = new WeakMap();

export function animate(element, name, phase = "enter") {
  if (!element) return [];
  const towards = TOWARDS.has(phase);
  // An entrance does not animate every property an exit changed (a clipped row would stay invisible).
  if (!towards) departures.get(element)?.forEach(({ controls, properties }) => {
    controls.cancel();
    properties.forEach(key => { element.style[key] = ""; });
  });
  const departed = [];
  departures.set(element, departed);
  let tracks = MOTION[name][phase];
  // Reduced motion: nothing travels. Content fades in or out; the page behind just stays.
  if (motionTravelDisabled()) tracks = phase === "behind" ? [] : [track(REDUCED_MS, "linear", { opacity: 0 })];
  return tracks.map(({ duration, easing, frames }) => {
    const sequence = frames.length > 1 || towards ? frames : [frames[0], REST];
    const properties = Object.keys(frames[0]);
    const keyframes = Object.fromEntries(properties.map(key => [key, sequence.map(frame => frame[key])]));
    const controls = play(element, keyframes, { duration: duration / 1000, ease: easeOf(easing) });
    if (towards) departed.push({ controls, properties });
    // Motion leaves the last frame inline; an element that arrived at its own style must not keep it.
    else controls.then(() => properties.forEach(key => { element.style[key] = ""; }));
    return controls;
  });
}

// The native bridge is injected by the Android shell; without one, or when it fails, nothing happens.
let bridge = null;
export function setHaptics(send) { bridge = send; }
export function haptic(type) {
  if (!type || !bridge) return;
  try { Promise.resolve(bridge(type)).catch(() => {}); } catch { /* feedback only */ }
}

export function runMotion(element, name, phase = "enter") {
  haptic(MOTION[name].haptic[phase]);
  return animate(element, name, phase);
}
