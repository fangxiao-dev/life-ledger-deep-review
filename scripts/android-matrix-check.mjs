// Screens 01, 02, 04 and 06 of the approved design, checked on a booted emulator in every combination of language,
// width, theme and text size, plus one killed process per screen. It starts no emulator. It ERASES THE DATA of the
// installed test app (the release id is refused) and puts the display size and font size back when it ends.
//   node scripts/android-matrix-check.mjs [--screen 01,02] [--lang zh,en,de] [--width 360,390,412]
//                                         [--theme light,dark] [--size normal,app-large,system-large]
//                                         [--inject overflow]   breaks every screen on purpose: the run must fail
// env: ADB or ANDROID_HOME, ANDROID_SERIAL, APP_ID (default: the test id), OUT (default: output/qa/tkt32).
// A filter leaves out combinations, so only a run without one counts as the matrix.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { welcomeText } from "../ui/android/welcome-text.js";
import { adb, pageEval, sh, sleep, until } from "./android-device.mjs";
import { ANDROID_TEST_ID } from "./android-manifest.mjs";
import { systemBarFrames } from "./android-window-flags.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD_KEY = "life-ledger-v1";
const DIFFERENCES = join(root, "scripts", "android-matrix-differences.json");

export const LANGS = ["zh", "en", "de"];
export const WIDTHS = { 360: 800, 390: 844, 412: 915 }; // dp width -> height of the emulated display
export const THEMES = ["light", "dark"];
// "Large text" has two independent sources, each checked by itself (not combined): the app's own display setting
// (--font-scale 1.2) and the system font size 1.3 (the WebView's text zoom).
export const SIZES = { normal: { app: "normal", system: 1 }, "app-large": { app: "large", system: 1 }, "system-large": { app: "normal", system: 1.3 } };
export const CHECKS = ["screen", "language", "theme", "width", "size", "overflow", "text", "primary", "screenshot"];
export const KILL_CHECKS = ["killed", "state"];

// The screens. `group` says which records the app holds: "welcome" none, "app" an existing user. `ready` marks the
// screen, `title` is a text it shows in that language, `ellipsis` lists the places where cut-off text is intended
// ({selector, reason}), `rows` the ones meant to be pushed sideways (same form). `open` goes there from a fresh start of the group. `dirty` types what must survive a kill,
// and `kept` reads it back. 04 and 06 are driven by the selectors of TKT-31 and TKT-06.
export const androidMatrixScreens = [
  {
    id: "01", name: "welcome", group: "welcome", design: "01-onboarding-1", ready: "main.welcome .welcome-features", root: "main.welcome",
    primary: ".welcome-foot .welcome-primary", title: lang => welcomeText[lang].introTitle, ellipsis: [], rows: [],
    open: [],
    // Contract: nothing was chosen, so a killed app starts on welcome screen 1 again and has written no record.
    afterKill: "01",
  },
  {
    id: "02", name: "start", group: "welcome", design: "02-onboarding-2", ready: "main.welcome .welcome-promises", root: "main.welcome",
    primary: ".welcome-foot .welcome-primary", title: lang => welcomeText[lang].startTitle, ellipsis: [], rows: [],
    open: [{ click: ".welcome-foot .welcome-primary" }],
    afterKill: "01",
  },
  {
    id: "04", name: "mood", group: "app", design: "04-capture-sheet", ready: ".ll-mood", root: "[role=dialog]:has(.ll-mood)",
    primary: ".ll-mood-submit", title: lang => ({ zh: "快速记录", en: "Quick capture", de: "Schnell erfassen" })[lang], ellipsis: [], rows: [],
    open: [{ click: ".ll-android-nav .kit-add" }, { segment: ["心情与习惯", "Mood & habits", "Stimmung"], unless: ".ll-mood" }],
    dirty: { click: ".ll-mood-card[data-tone=good]" },
    kept: `document.querySelector(".ll-mood-card[data-tone=good]")?.getAttribute("aria-pressed") === "true"`,
  },
  {
    id: "06", name: "money", group: "app", design: "06-money-keypad", ready: ".ll-money", root: "[role=dialog]:has(.ll-money)",
    primary: ".ll-keypad .kit-key-confirm", title: lang => ({ zh: "记一笔 €", en: "Entry €", de: "Buchung €" })[lang], ellipsis: [],
    rows: [{ selector: ".ll-money-chips", reason: "the usual categories run off the edge in the approved screen 06 too; all of them are in the picker" }],
    open: [{ click: ".ll-android-nav .kit-add" }, { segment: ["记一笔 €", "Entry €", "Buchung €"], unless: ".ll-money" }],
    dirty: { key: "7" },
    kept: `document.querySelector(".ll-money-number")?.textContent === "7"`,
  },
];

export function conditions(filter = {}) {
  const pick = (name, all) => {
    const wanted = filter[name];
    if (!wanted) return all;
    const unknown = wanted.filter(value => !all.includes(value));
    if (unknown.length || !wanted.length) throw new Error(`--${name}: unknown ${unknown.join(", ") || "(empty)"}; one of ${all.join(", ")}`);
    return all.filter(value => wanted.includes(value));
  };
  const out = [];
  for (const width of pick("width", Object.keys(WIDTHS))) for (const size of pick("size", Object.keys(SIZES)))
    for (const lang of pick("lang", LANGS)) for (const theme of pick("theme", THEMES)) out.push({ width: Number(width), size, lang, theme });
  return out;
}

export function parseArgs(argv) {
  const filter = {};
  let inject = "";
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, ""), value = argv[i + 1];
    if (name === "inject" && value === "overflow") inject = value;
    else if (["screen", "lang", "width", "theme", "size"].includes(name) && value) filter[name] = value.split(",");
    else throw new Error(`unknown argument ${argv[i]} ${value ?? ""}`);
  }
  const ids = androidMatrixScreens.map(screen => screen.id);
  if (filter.screen?.some(id => !ids.includes(id))) throw new Error(`--screen: one of ${ids.join(", ")}`);
  return { filter, inject, screens: androidMatrixScreens.filter(screen => !filter.screen || filter.screen.includes(screen.id)) };
}

// ---- judging (pure; everything that was not read is a failure)

const SLACK = 1.5; // CSS pixels: font boxes are a little taller than their lines
const number = Number.isFinite;

// Text that is cut by a parent, leaves the screen or lies under a system bar. What scrolls up and down cuts nothing
// for good, so such text is only looked at where it shows. Sideways any cut counts, except in a registered row that
// really can be pushed ("row").
export function textProblems(boxes, view, safe) {
  if (!boxes?.length) return ["no text was read"];
  if (![view?.width, view?.height, safe?.top, safe?.bottom].every(number)) return ["the screen or the bars were not read"];
  const out = new Set();
  for (const box of boxes) {
    const name = JSON.stringify(box.text.slice(0, 40));
    for (const rect of box.rects) {
      const r = { ...rect };
      for (const clip of box.clips) {
        for (const [mode, low, high] of [[clip.x, "left", "right"], [clip.y, "top", "bottom"]]) {
          if (!mode) continue;
          if (mode !== "row" && (mode === "hidden" || low === "left") && !box.ellipsis && (r[low] < clip[low] - SLACK || r[high] > clip[high] + SLACK)) out.add(`${name} is cut by its parent`);
          r[low] = Math.max(r[low], clip[low]);
          r[high] = Math.min(r[high], clip[high]);
        }
      }
      if (r.right - r.left <= 0.5 || r.bottom - r.top <= 0.5) continue;
      if (r.left < -SLACK || r.right > view.width + SLACK || r.top < -SLACK || r.bottom > view.height + SLACK) out.add(`${name} leaves the screen`);
      else if (r.top < safe.top - SLACK || r.bottom > view.height - safe.bottom + SLACK) out.add(`${name} is under a system bar`);
    }
  }
  return [...out];
}

function luminance(colour) {
  const parts = colour?.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
  if (!parts || parts[4] === "0") return null;
  return (0.2126 * parts[1] + 0.7152 * parts[2] + 0.0722 * parts[3]) / 255;
}

// What one combination shows against what it should: one entry per check but "screenshot", "" when it holds.
export function judgeReading(reading, want) {
  const r = reading || {};
  const light = luminance(r.background);
  const view = { width: r.width, height: r.height };
  const primary = r.primary;
  const inside = primary && want.safe && number(r.width) && primary.right - primary.left > 0 && primary.left >= -SLACK
    && primary.right <= r.width + SLACK && primary.top >= want.safe.top - SLACK && primary.bottom <= r.height - want.safe.bottom + SLACK;
  return {
    // The title as text with a place of its own: one only for screen readers does not count.
    screen: r.ready === true && r.boxes?.some(box => box.text.includes(want.title) && box.rects.some(rect => rect.right > rect.left && rect.bottom > rect.top))
      ? "" : `not on the screen with ${JSON.stringify(want.title)}`,
    language: r.lang?.startsWith(want.lang) ? "" : `the page language is ${r.lang}, want ${want.lang}`,
    theme: r.theme === want.theme && light !== null && (light < 0.5) === (want.theme === "dark") ? ""
      : `theme ${r.theme}, background ${r.background}, want ${want.theme}`,
    width: Math.abs(r.width - want.width) < 0.5 && Math.abs(r.height - want.height) < 2 ? ""
      : `the page is ${r.width}x${r.height}, want ${want.width}x${want.height}`,
    size: Math.abs(r.fontScale - (SIZES[want.size].app === "large" ? 1.2 : 1)) < 0.01 && Math.abs(r.textZoom - SIZES[want.size].system) < 0.05 ? ""
      : `--font-scale ${r.fontScale}, text zoom ${r.textZoom}, want ${want.size}`,
    overflow: number(r.overflow) && r.overflow <= 0.5 ? "" : `${r.overflow} px of horizontal overflow`,
    text: [...textProblems(r.boxes, view, want.safe), ...(r.ellipsis ?? []).map(text => `no room for ${JSON.stringify(text)}`)].slice(0, 6).join("; "),
    primary: inside && primary.hit === true ? "" : `the main button is ${primary ? `at ${JSON.stringify(primary)}` : "missing"}`,
  };
}

// The register of differences from the approved screens. A person compares the side-by-side pictures and writes
// each difference down; the script can only insist that this was done.
//   {"01": {"reviewed": true, "differences": [{"difference": "...", "status": "removed" | "accepted", "reason": "..."}]}}
export function registerProblems(register, id) {
  const entry = register?.[id];
  if (!entry || entry.reviewed !== true || !Array.isArray(entry.differences)) return [`screen ${id}: not compared with the design yet`];
  return entry.differences.flatMap(item => {
    if (!item.difference?.trim()) return [`screen ${id}: an entry without a difference`];
    if (item.status === "removed" || (item.status === "accepted" && item.reason?.trim())) return [];
    return [`screen ${id}: unsettled difference: ${item.difference}`];
  });
}

export const comboId = (screen, cond) => `${screen.id}-${cond.lang}-${cond.width}-${cond.theme}-${cond.size}`;

// Compares what ran with what the manifest asks for.
export function summarize(results, screens, conds) {
  const combos = results.filter(result => !result.kill), kills = results.filter(result => result.kill);
  const assertions = results.reduce((sum, result) => sum + Object.keys(result.checks).length, 0);
  const failed = results.reduce((sum, result) => sum + Object.values(result.checks).filter(Boolean).length, 0);
  const expected = { combos: screens.length * conds.length, kills: screens.length };
  expected.assertions = expected.combos * CHECKS.length + expected.kills * KILL_CHECKS.length;
  const missing = [];
  if (!expected.combos) missing.push("nothing was asked for");
  // By name: a combination that ran twice does not stand in for one that did not.
  const ids = { combos: screens.flatMap(screen => conds.map(cond => comboId(screen, cond))), kills: screens.map(screen => `${screen.id}-kill`) };
  for (const [what, ran] of [["combos", combos], ["kills", kills]]) {
    if (ran.length !== ids[what].length) missing.push(`${what}: ${ran.length} ran, the list has ${ids[what].length}`);
    for (const id of ids[what]) if (!ran.some(result => result.id === id)) missing.push(`${id} did not run`);
  }
  if (assertions !== expected.assertions) missing.push(`${assertions} assertions ran, the list has ${expected.assertions}`);
  return { combos: combos.length, kills: kills.length, assertions, failed, expected, missing, ok: !failed && !missing.length };
}

// ---- the page side

// Runs in the page: everything judgeReading() needs, from the screen's root element down.
export function collect({ rootSelector, readySelector, primarySelector, ellipsis, rows, inject }) {
  const top = document.querySelector(rootSelector);
  if (!top || !document.querySelector(readySelector)) return { ready: false };
  if (inject && !document.querySelector("#llInject")) {
    const wide = (top.querySelector(".welcome-body") || top).appendChild(document.createElement("div"));
    wide.id = "llInject";
    wide.style.cssText = "width:2000px;flex-shrink:0;white-space:nowrap;order:-1";
    wide.textContent = "injected overflow ".repeat(20);
    wide.parentElement.prepend(wide);
  }
  const box = element => { const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom }; };
  const shown = element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const hidden = element => { // screen-reader text is a 1px box
    for (let at = element; at && at !== top; at = at.parentElement) {
      const r = at.getBoundingClientRect();
      if (getComputedStyle(at).overflow !== "visible" && (r.width <= 1 || r.height <= 1)) return true;
    }
    return !shown(element);
  };
  const isRow = element => rows.some(item => element.matches(item.selector)) && ["auto", "scroll"].includes(getComputedStyle(element).overflowX);
  const clips = element => {
    const out = [];
    for (let at = element; at && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at);
      const mode = value => (value === "auto" || value === "scroll" ? "scroll" : value === "visible" ? "" : "hidden");
      if (mode(style.overflowX) || mode(style.overflowY)) out.push({ ...box(at), x: isRow(at) ? "row" : mode(style.overflowX), y: mode(style.overflowY) });
    }
    return out;
  };
  const elements = [top, ...top.querySelectorAll("*")].filter(element => !hidden(element));
  const cut = elements.filter(element => getComputedStyle(element).textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth + 1);
  const registered = element => ellipsis.some(item => element.closest(item.selector));
  const boxes = [], short = [];
  const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement, text = node.textContent.trim();
    if (!text || parent.closest("svg, select, textarea, style") || hidden(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    boxes.push({
      text, clips: clips(parent), ellipsis: cut.some(element => element.contains(parent) && registered(element)),
      rects: [...range.getClientRects()].map(({ left, top, right, bottom }) => ({ left, top, right, bottom })),
    });
  }
  for (const field of elements.filter(element => element.matches("input:not([type=hidden]), textarea"))) {
    boxes.push({ text: field.value || field.placeholder || "(field)", clips: clips(field.parentElement), ellipsis: false, rects: [box(field)] });
    // A one-line field hides what does not fit without a trace.
    if (field.matches("textarea")) continue;
    const style = getComputedStyle(field), pen = document.createElement("canvas").getContext("2d");
    pen.font = style.font;
    const room = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (pen.measureText(field.value || field.placeholder).width > room + 1) short.push(field.value || field.placeholder);
  }
  let overflow = document.documentElement.scrollWidth - innerWidth;
  for (const element of elements) {
    const style = getComputedStyle(element);
    // A row starts at its first item; what lies before its start could never be reached.
    if (isRow(element) && element.firstElementChild) overflow = Math.max(overflow, element.getBoundingClientRect().left - element.scrollLeft - element.firstElementChild.getBoundingClientRect().left - 1);
    if (!isRow(element) && (style.overflowX === "auto" || style.overflowX === "scroll")) overflow = Math.max(overflow, element.scrollWidth - element.clientWidth);
    const r = box(element);
    for (const clip of clips(element.parentElement)) {
      if (!clip.x) continue;
      r.left = Math.max(r.left, clip.left);
      r.right = Math.min(r.right, clip.right);
    }
    if (r.right > r.left + 1) overflow = Math.max(overflow, r.right - innerWidth, -r.left);
  }
  const button = document.querySelector(primarySelector);
  let primary = null;
  if (button && !hidden(button)) {
    const r = box(button);
    // The middle and near each edge: nothing may lie over the button.
    const points = [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.15], [0.5, 0.85]];
    primary = { ...r, hit: points.every(([x, y]) => button.contains(document.elementFromPoint(r.left + (r.right - r.left) * x, r.top + (r.bottom - r.top) * y))) };
  }
  let background = "";
  for (let at = button?.parentElement || top; at; at = at.parentElement) {
    background = getComputedStyle(at).backgroundColor;
    if (background !== "rgba(0, 0, 0, 0)") break;
  }
  const probe = document.body.appendChild(document.createElement("span"));
  probe.style.cssText = "position:absolute;visibility:hidden;font-size:100px";
  const textZoom = parseFloat(getComputedStyle(probe).fontSize) / 100;
  probe.remove();
  return {
    ready: true, text: top.textContent, lang: document.documentElement.lang, theme: document.documentElement.dataset.theme,
    width: innerWidth, height: innerHeight, fontScale: parseFloat(getComputedStyle(top).getPropertyValue("--font-scale")),
    textZoom, background, boxes, overflow: Math.round(overflow * 10) / 10, primary,
    ellipsis: [...cut.filter(element => !registered(element)).map(element => element.textContent.trim()), ...short].map(text => text.slice(0, 40)),
  };
}

// The stored main record, or null; read past the app.
const recordExists = `new Promise((done, fail) => {
  if (localStorage.getItem("${RECORD_KEY}") != null) return done(true);
  const open = indexedDB.open("life-ledger-store");
  open.onupgradeneeded = () => open.result.createObjectStore("kv");
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const get = open.result.transaction("kv").objectStore("kv").get("${RECORD_KEY}");
    get.onsuccess = () => { open.result.close(); done(get.result != null); };
  };
})`;

// ---- the device

async function run({ screens, filter, inject }) {
  const APP = process.env.APP_ID || ANDROID_TEST_ID;
  const OUT = resolve(process.env.OUT || join(root, "output", "qa", "tkt32"));
  if (!APP.endsWith(".androidtest")) throw new Error(`${APP}: this erases the app's data, so only a test id is accepted`);
  if (sh("getprop ro.boot.qemu") !== "1") throw new Error("this changes the display size: emulators only");
  if (!sh(`pm list packages ${APP}`).split(/\s+/).includes(`package:${APP}`)) throw new Error(`${APP} is not installed`);
  const conds = conditions(filter);
  const js = pageEval(APP);
  const results = [];
  mkdirSync(join(OUT, "shots"), { recursive: true });

  const override = (command, what) => sh(`wm ${command}`).match(new RegExp(`Override ${what}: (\\S+)`))?.[1] ?? "reset";
  const saved = { size: override("size", "size"), density: override("density", "density"), font: sh("settings get system font_scale") };
  let restored = false;
  const notRestored = [];
  const restore = () => {
    if (restored) return;
    restored = true;
    for (const command of [`wm size ${saved.size}`, `wm density ${saved.density}`,
      saved.font === "null" ? "settings delete system font_scale" : `settings put system font_scale ${saved.font}`,
      `pm clear ${APP}`]) { // the app's language, theme and text size go with its data
      try { sh(command); } catch {
        try { sh(command); } catch (error) { notRestored.push(command); console.error(`could not restore: ${command}: ${error.message}`); }
      }
    }
  };
  // "exit" also covers a crash that never reaches the finally below, such as a closed output pipe.
  process.on("exit", restore);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));

  const has = selector => js(`!!document.querySelector(${JSON.stringify(selector)})`);
  const settle = async () => {
    let last;
    await until("a steady page", async () => {
      const previous = last;
      last = await js(`document.fonts.ready.then(() => JSON.stringify([innerWidth, innerHeight, document.getAnimations()
        .filter(a => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity).length,
        [...document.querySelectorAll("main.welcome, [role=dialog]")].map(e => Object.values(e.getBoundingClientRect().toJSON()))]))`);
      return last === previous;
    }, 8000);
  };
  const started = group => until(`the ${group} start`, () => js(group === "welcome"
    ? `!!document.querySelector("main.welcome")`
    : `document.readyState === "complete" && !!window.LifeLedgerTodayWidgets && !!document.querySelector(".ll-android-nav")`), 60_000);
  const launch = async group => {
    sh(`am force-stop ${APP}`);
    sh(`am start -W -n ${APP}/.MainActivity`);
    await started(group);
  };
  const reload = async group => {
    await js("window.llBefore = true; location.reload()");
    await until("the reload", async () => !await js("!!window.llBefore"), 30_000);
    await started(group);
    if (group === "app") await js(`document.querySelector("[data-tc-onboard-dismiss]")?.click()`);
  };
  const click = async selector => {
    await until(selector, () => has(selector), 5000);
    await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };
  const act = async step => {
    if (step.click) await click(step.click);
    else if (step.key) await js(`[...document.querySelectorAll(".ll-keypad button")].find(b => b.textContent.trim() === ${JSON.stringify(step.key)}).click()`);
    else if (!await has(step.unless)) {
      await js(`[...document.querySelectorAll("[role=dialog] :is(button, [role=tab], [role=radio])")]
        .find(e => ${JSON.stringify(step.segment)}.includes(e.textContent.trim()))?.click()`);
    }
  };
  const open = async screen => {
    for (const step of screen.open) await act(step);
    await until(`screen ${screen.id} (${screen.ready})`, () => has(screen.ready), 5000);
    await settle();
  };
  // An existing user with made-up habits, or nobody.
  let group = "";
  const enter = async wanted => {
    if (wanted === group) return;
    group = "";
    sh(`pm clear ${APP}`);
    await launch("welcome");
    if (wanted === "app") {
      await click(".welcome-skip");
      await started("app");
      await js(`window.LifeLedgerData.update(data => { data.habits = ["A", "B", "C"].map((letter, i) => ({ id: "h-" + i, name: "习惯 " + letter,
        icon: "target", color: "sage", active: true, versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", scheduleTime: "",
        periodTarget: null, countsTowardDaily: true, effectiveDate: "2026-01-01" }] })); })`);
      await sleep(1000); // the save
    }
    group = wanted;
  };
  const prefs = ({ lang, theme, size }) => js(`(() => {
    localStorage.setItem("life-ledger-language", "${lang}");
    localStorage.setItem("life-ledger-language-preference-set", "true");
    localStorage.setItem("life-ledger-theme", "${theme}");
    localStorage.setItem("life-ledger-android-display-v1", '{"fontScale":"${SIZES[size].app}"}');
  })()`);
  // What the system says its bars measure, in CSS pixels.
  const bars = async () => {
    const dump = sh("dumpsys window");
    const frames = systemBarFrames(dump);
    if (!frames.status || !frames.navigation) throw new Error("the system bars were not read");
    const ratio = await js("devicePixelRatio");
    return { top: (frames.status[3] - frames.status[1]) / ratio, bottom: (frames.navigation[3] - frames.navigation[1]) / ratio };
  };
  const display = ({ width, size }) => {
    sh(`wm size ${width * 3}x${WIDTHS[width] * 3}`);
    sh("wm density 480");
    sh(`settings put system font_scale ${SIZES[size].system.toFixed(1)}`);
  };

  const unwired = new Map(); // screen id -> why it cannot be reached; asked once, then every combination fails
  const failAll = (names, why) => Object.fromEntries(names.map(name => [name, why]));
  const report = result => {
    // dark-derived: no screen of package one has an approved dark picture (spec 3.6).
    if (result.id.includes("-dark-")) result.derived = "dark-derived";
    results.push(result);
    const failed = Object.entries(result.checks).filter(([, problem]) => problem);
    console.log(`${failed.length ? "FAIL" : "ok  "} ${result.id}${failed.map(([name, problem]) => `\n       ${name}: ${problem}`).join("")}`);
  };
  const began = Date.now();
  try {
    let shownDisplay = "";
    const groups = [...new Set(screens.map(screen => screen.group))];
    for (const want of groups.flatMap(name => conds.map(cond => ({ name, cond })))) {
      const { name, cond } = want;
      const mine = screens.filter(screen => screen.group === name);
      let prepared = "";
      try {
        const key = `${cond.width}-${SIZES[cond.size].system}`;
        if (key !== shownDisplay || name !== group) {
          shownDisplay = "";
          display(cond);
          await enter(name);
          await launch(name);
          shownDisplay = key;
        }
        await prefs(cond);
        await reload(name);
      } catch (error) {
        prepared = error.message;
        group = "";
      }
      for (const screen of mine) {
        const id = comboId(screen, cond);
        if (prepared || unwired.has(screen.id)) {
          report({ id, checks: failAll(CHECKS, prepared || unwired.get(screen.id)) });
          continue;
        }
        try {
          try {
            await open(screen);
          } catch (error) {
            // Never reached yet: the app has no such screen.
            if (screen.group === "app" && !results.some(result => result.id.startsWith(`${screen.id}-`))) {
              unwired.set(screen.id, `not wired: ${error.message}`);
            }
            throw error;
          }
          const reading = await js(`(${collect})(${JSON.stringify({ rootSelector: screen.root, readySelector: screen.ready,
            primarySelector: screen.primary, ellipsis: screen.ellipsis, rows: screen.rows, inject })})`);
          const shot = join(OUT, "shots", `${id}.png`);
          rmSync(shot, { force: true });
          const png = adb("exec-out", "screencap", "-p");
          writeFileSync(shot, png);
          const pixels = png.length > 24 ? [png.readUInt32BE(16), png.readUInt32BE(20)] : [];
          report({ id, checks: {
            ...judgeReading(reading, { ...cond, height: WIDTHS[cond.width], title: screen.title(cond.lang), safe: await bars() }),
            screenshot: pixels[0] === cond.width * 3 && pixels[1] === WIDTHS[cond.width] * 3 ? "" : `the screenshot is ${pixels.join("x")}`,
          } });
        } catch (error) {
          report({ id, checks: failAll(CHECKS, unwired.get(screen.id) || error.message) });
        }
        // The next screen of the group starts from the group's first page again.
        if (screen.group === "app" && !unwired.has(screen.id)) await reload("app").catch(() => { shownDisplay = ""; });
      }
    }

    // One killed process per screen, in the first condition of the run.
    for (const screen of screens) {
      const id = `${screen.id}-kill`;
      if (unwired.has(screen.id)) {
        report({ id, kill: true, checks: failAll(KILL_CHECKS, unwired.get(screen.id)) });
        continue;
      }
      const checks = failAll(KILL_CHECKS, "not reached");
      try {
        display(conds[0]);
        group = "";
        await enter(screen.group);
        await launch(screen.group);
        await prefs(conds[0]);
        await reload(screen.group);
        await open(screen);
        if (screen.dirty) await act(screen.dirty);
        await sleep(1000); // a draft is written
        const before = sh(`pidof ${APP}`);
        sh(`am force-stop ${APP}`);
        const gone = sh(`pidof ${APP} || true`) === "";
        sh(`am start -W -n ${APP}/.MainActivity`);
        await started(screen.group);
        checks.killed = before && gone && sh(`pidof ${APP}`) !== before ? "" : "the process was not replaced";
        if (screen.group === "welcome") {
          const first = androidMatrixScreens.find(item => item.id === screen.afterKill);
          await settle();
          checks.state = await has(first.ready) && !await js(recordExists) ? "" : "not back on welcome screen 1 without a record";
        } else {
          await js(`document.querySelector("[data-tc-onboard-dismiss]")?.click()`);
          await open(screen);
          checks.state = await js(screen.kept) ? "" : "the draft is gone";
        }
        writeFileSync(join(OUT, "shots", `${id}.png`), adb("exec-out", "screencap", "-p"));
      } catch (error) {
        for (const name of KILL_CHECKS) if (checks[name] === "not reached") checks[name] = error.message;
      }
      report({ id, kill: true, checks });
    }
  } finally {
    restore();
    js.close();
  }

  const summary = summarize(results, screens, conds);
  if (notRestored.length) { summary.ok = false; summary.missing.push(`the device was not put back: ${notRestored.join(", ")}`); }
  const differences = await sideBySide(screens, conds, OUT);
  writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2));
  const partial = Object.keys(filter).length > 0 || Boolean(inject);
  console.log(`\nscreens ${screens.length} of ${androidMatrixScreens.length}, conditions ${conds.length} of ${conditions().length}, `
    + `combinations ${summary.combos} of ${summary.expected.combos}, killed cases ${summary.kills} of ${summary.expected.kills}`);
  console.log(`assertions ${summary.assertions} of ${summary.expected.assertions}, failed ${summary.failed}, unsettled differences ${differences.length}`);
  for (const line of [...summary.missing, ...differences]) console.log(`FAIL ${line}`);
  console.log(`${Math.round((Date.now() - began) / 1000)} s; ${OUT}${partial ? "; PARTIAL run, not the matrix" : ""}`);
  const passed = summary.ok && !differences.length;
  if (passed && !partial) console.log("THE WHOLE MATRIX PASSED");
  return passed;
}

// Each screen's approved picture beside the 412 light Chinese screenshot, and what the register still misses.
async function sideBySide(screens, conds, out) {
  if (!conds.some(c => c.width === 412 && c.lang === "zh" && c.theme === "light" && c.size === "normal")) return [];
  const { playwrightRoot } = await import("../tests/playwright-resolve.mjs");
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  const register = existsSync(DIFFERENCES) ? JSON.parse(readFileSync(DIFFERENCES, "utf8")) : {};
  writeFileSync(join(out, "differences-template.json"), JSON.stringify(Object.fromEntries(screens.map(screen =>
    [screen.id, register[screen.id] ?? { reviewed: false, differences: [{ difference: "", status: "removed | accepted", reason: "" }] }])), null, 2));
  const browser = await chromium.launch({ channel: "chromium" });
  const problems = [];
  try {
    const page = await browser.newPage({ viewport: { width: 848, height: 940 } });
    for (const screen of screens) {
      const shot = join(out, "shots", `${screen.id}-zh-412-light-normal.png`);
      if (!existsSync(shot)) {
        problems.push(`screen ${screen.id}: no screenshot to compare`);
        continue;
      }
      const image = file => `<img style="width:412px" src="data:image/png;base64,${readFileSync(file).toString("base64")}">`;
      await page.setContent(`<body style="margin:8px;display:flex;gap:8px;align-items:flex-start;background:#f0f">`
        + `${image(join(root, "docs/android-design/screens-png", `${screen.design}.png`))}${image(shot)}</body>`);
      await page.screenshot({ path: join(out, `side-${screen.id}.png`), fullPage: true });
      problems.push(...registerProblems(register, screen.id));
    }
  } finally {
    await browser.close();
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await run(parseArgs(process.argv.slice(2))) ? 0 : 1);
}
