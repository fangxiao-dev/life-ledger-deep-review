import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { haptic, onInsets, ringerMode, startNative } from "../ui/android/native.js";
import { MOTION } from "../ui/kit/motion.js";
import { windowAppearance } from "../scripts/android-window-flags.mjs";

const file = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const tick = () => new Promise(resolve => setImmediate(resolve));
const INSETS = { top: 52, right: 0, bottom: 24, left: 0, keyboard: 0 };

function fakePage(invoke) {
  const style = new Map(), classes = new Set();
  globalThis.window = new EventTarget();
  let themed = () => {};
  globalThis.MutationObserver = class {
    constructor(run) { themed = run; }
    observe(node, options) { assert.deepEqual(options, { attributeFilter: ["data-theme"] }); }
  };
  globalThis.document = {
    activeElement: null,
    documentElement: {
      dataset: { theme: "light" },
      style: { setProperty: (name, value) => style.set(name, value) },
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    },
  };
  globalThis.requestAnimationFrame = run => run();
  globalThis.__TAURI__ = invoke && { core: { invoke } };
  const push = detail => window.dispatchEvent(Object.assign(new Event("life-ledger-insets"), { detail }));
  const theme = value => { document.documentElement.dataset.theme = value; themed(); };
  return { style, classes, push, theme };
}

test("without a bridge, or when it fails, nothing throws and the ringer mode is unknown", async () => {
  for (const invoke of [undefined, () => Promise.reject(new Error("no plugin")), () => { throw new Error("broken"); }]) {
    const page = fakePage(invoke);
    startNative();
    await haptic("CONFIRM");
    assert.deepEqual(await ringerMode(), { mode: "unknown" });
    await tick();
    assert.equal(page.style.size, 0, "no variable: the style sheets fall back to env()");
  }
});

test("haptics and ringer mode go through the bridge; an unexpected answer is unknown", async () => {
  const calls = [];
  let answer = { mode: "dnd" };
  fakePage(async (command, args) => { calls.push([command, args]); return answer; });
  await haptic("CONFIRM");
  assert.deepEqual(calls, [["android_haptic", { kind: "CONFIRM" }]]);
  assert.deepEqual(await ringerMode(), { mode: "dnd" });
  for (answer of [{ mode: "loud" }, {}, null]) assert.deepEqual(await ringerMode(), { mode: "unknown" });
});

test("the system bar icons follow the page theme, at start and on each change", async () => {
  const calls = [];
  const page = fakePage(async (command, args) => { if (command === "android_system_bars") calls.push(args); return INSETS; });
  startNative();
  page.theme("dark");
  page.theme("light");
  await tick();
  assert.deepEqual(calls, [{ dark: false }, { dark: true }, { dark: false }]);
  // The same names on the way through Rust to the plugin, and applied again on a new Activity and a system change.
  const kotlin = file("src-tauri/android/src/main/java/ShellPlugin.kt");
  const rust = file("src-tauri/src/mobile/shell.rs");
  assert.match(rust, /call\(shell, "systemBars", json!\(\{ "dark": dark \}\)\)/);
  assert.match(kotlin, /class SystemBarsArgs \{\s*var dark: Boolean/);
  assert.match(kotlin, /fun systemBars\(invoke: Invoke\)/);
  assert.match(kotlin, /isAppearanceLightStatusBars = !dark\s*isAppearanceLightNavigationBars = !dark/);
  const body = start => kotlin.slice(kotlin.indexOf(start)).split("\n    }")[0];
  assert.match(body("private fun bind("), /paintBars\(\)/);
  // API 26 to 28 paint a scrim behind the navigation buttons by the system's theme: it has to follow the page too.
  assert.match(body("private fun paintBars("), /SDK_INT in Build\.VERSION_CODES\.O\.\.Build\.VERSION_CODES\.P\) \{[\s\S]*navigationBarColor =\s*if \(dark\) Color\.argb\(0x80, 0x1b, 0x1b, 0x1b\) else Color\.argb\(0xe6, 0xff, 0xff, 0xff\)/);
  assert.match(body("override fun onConfigurationChanged("), /post \{ paintBars\(\) \}/);
});

test("insets are asked once, follow pushes and ignore malformed values", async () => {
  const page = fakePage(async () => INSETS);
  const seen = [];
  const stop = onInsets(value => seen.push(value));
  await tick();
  page.push({ ...INSETS, top: 30 });
  page.push({ ...INSETS, top: "30" });
  page.push(null);
  stop();
  page.push(INSETS);
  assert.deepEqual(seen.map(value => value.top), [52, 30]);
});

test("a push that beats the first answer wins", async () => {
  const page = fakePage(async () => INSETS);
  const seen = [];
  onInsets(value => seen.push(value.top));
  page.push({ ...INSETS, top: 30 });
  await tick();
  assert.deepEqual(seen, [30]);
});

test("insets become CSS variables and the focused field is scrolled into view above the keyboard", async () => {
  const page = fakePage(async () => INSETS);
  startNative();
  await tick();
  assert.deepEqual(Object.fromEntries(page.style), {
    "--ll-safe-top": "52px", "--ll-safe-right": "0px", "--mobile-nav-safe-bottom": "24px", "--ll-safe-left": "0px",
  });
  let scrolled = 0;
  document.activeElement = { matches: () => true, scrollIntoView: () => { scrolled += 1; } };
  window.dispatchEvent(new Event("resize"));
  assert.equal(scrolled, 0, "keyboard closed");
  page.push({ ...INSETS, bottom: 0, keyboard: 300 });
  assert.equal(scrolled, 1);
  assert.ok(page.classes.has("ll-keyboard-open"));
  window.dispatchEvent(new Event("resize"));
  assert.equal(scrolled, 2);
  page.push(INSETS);
  assert.ok(!page.classes.has("ll-keyboard-open"));
});

// A wrong name anywhere on the way is silent on the device: the plugin answers, and nothing is felt.
test("every haptic the kit uses has its branch in the plugin, under the names Rust sends", () => {
  const kotlin = file("src-tauri/android/src/main/java/ShellPlugin.kt");
  const branches = kotlin.slice(kotlin.indexOf("fun haptic("), kotlin.indexOf("fun ringerMode("));
  const used = new Set(Object.values(MOTION).flatMap(motion => Object.values(motion.haptic)));
  assert.ok(used.size >= 5);
  for (const type of used) {
    assert.match(branches, new RegExp(`"${type}" ->[^"]*?HapticFeedbackConstants\\.${type}\\b`), type);
  }
  const rust = file("src-tauri/src/mobile/shell.rs");
  const [, key] = rust.match(/call\(shell, "haptic", json!\(\{ "(\w+)": kind \}\)\)/);
  assert.match(kotlin, new RegExp(`class HapticArgs \\{\\s*var ${key}: String`));
  assert.match(branches, new RegExp(`parseArgs\\(HapticArgs::class\\.java\\)\\.${key}\\)`));
});

test("the Back hook the plugin calls on a replaced Activity is the one the page sets", () => {
  const kotlin = file("src-tauri/android/src/main/java/ShellPlugin.kt");
  const [, hook] = kotlin.match(/typeof window\.(\w+) === 'function' && \(window\.\1\(\), true\)/);
  assert.match(file("ui/android-back-dom.js"), new RegExp(`win\\.${hook} = handler;`));
  assert.match(kotlin, /if \(activity === current\) return/, "never a second callback on the Activity that has Tauri's");
});

// Without a rebuilt WebView nothing else follows a new system font size.
test("the text zoom follows the font scale by one rule, at start and on a change", () => {
  const kotlin = file("src-tauri/android/src/main/java/ShellPlugin.kt");
  assert.equal(kotlin.match(/textZoom = /g).length, 1);
  assert.match(kotlin, /web\.settings\.textZoom = \(fontScale \* 100\)\.toInt\(\)/); // AwSettings truncates
  const body = name => kotlin.slice(kotlin.indexOf(`override fun ${name}(`)).split("\n    }")[0];
  assert.match(body("load"), /followFontScale\(webView, current\.resources\.configuration\.fontScale\)/);
  assert.match(body("onConfigurationChanged"), /followFontScale\(it, newConfig\.fontScale\)/);
});

// The effect only shows on a device (scripts/android-native-check.mjs compares the page size with a cold start).
test("after a display size change the page is compared with the view and the view resized, a limited number of times", () => {
  const kotlin = file("src-tauri/android/src/main/java/ShellPlugin.kt");
  const change = kotlin.slice(kotlin.indexOf("override fun onConfigurationChanged(")).split("\n    }")[0];
  assert.match(change, /newConfig\.densityDpi != densityDpi[\s\S]*fitPage\(\d+\)/);
  const fit = kotlin.slice(kotlin.indexOf("private fun fitPage(")).split("\n    }")[0];
  assert.match(fit, /if \(tries <= 0\) return/);
  assert.equal(fit.match(/fitPage\(tries - 1\)/g).length, 2, "every repeat counts down");
  assert.ok(!/setPadding/.test(kotlin.slice(kotlin.indexOf("private fun resize(")).split("\n    }")[0]), "the padding is the keyboard's");
});

test("a replaced Activity brings its display size up to date and has the page checked", () => {
  const kotlin = file("src-tauri/android/src/main/java/ShellPlugin.kt");
  const resume = kotlin.slice(kotlin.indexOf("override fun onResume(")).split("\n    }")[0];
  assert.match(resume, /densityDpi = activity\.resources\.configuration\.densityDpi[\s\S]*fitPage\(\d+\)/);
});

// As the emulator printed it: "sim={...}" closes a brace long before the flags.
const WINDOW = `  Window #7 Window{1a2b3c u0 app.example/app.example.MainActivity}:
    mAttrs={(0,0)(fillxfill) sim={adjust=resize} layoutInDisplayCutoutMode=always ty=BASE_APPLICATION wanim=0x1030309
      fl=LAYOUT_IN_SCREEN
      pfl=USE_BLAST
      vsysui=LIGHT_STATUS_BAR LIGHT_NAVIGATION_BAR
      apr=LIGHT_STATUS_BARS LIGHT_NAVIGATION_BARS
`;

test("the appearance flags come from the app window's apr line; none is not the same as not read", () => {
  const other = `  Window #6 Window{9f u0 StatusBar}:\n    mAttrs={ty=STATUS_BAR\n      fl=NOT_FOCUSABLE\n      apr=LIGHT_STATUS_BARS\n`;
  const read = dump => windowAppearance(other + dump, "app.example");
  assert.deepEqual(read(WINDOW), ["LIGHT_STATUS_BARS", "LIGHT_NAVIGATION_BARS"]);
  assert.deepEqual(read(WINDOW.replace(/ +apr=.*\n/, "")), []);
  assert.equal(read(""), null);
  assert.equal(read(WINDOW.split("\n").slice(0, 2).join("\n")), null, "a block without its attribute lines");
});
