import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { clipboardText, haptic, onInsets, ringerMode, startNative } from "../ui/android/native.js";
import { MOTION } from "../ui/kit/motion.js";
import { barContrast, quickTileIcon, systemBarFrames, systemUiCentre, windowAppearance } from "../scripts/android-window-flags.mjs";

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

// Lines cut from real `dumpsys window` outputs of the emulators.
const BARS_API33 = `      mPrivacyIndicatorBounds=PrivacyIndicatorBounds {static bounds=Rect(827, 0 - 1043, 128) rotation=0}
        InsetsSource type=ITYPE_STATUS_BAR frame=[0,0][1080,128] visible=true insetsRoundedCornerFrame=false
        InsetsSource type=ITYPE_NAVIGATION_BAR frame=[0,2337][1080,2400] visible=true insetsRoundedCornerFrame=false
        InsetsSource type=ITYPE_LEFT_GESTURES frame=[0,0][78,2400] visible=true insetsRoundedCornerFrame=false
`;
const BARS_API35 = `        InsetsSource id=a07f0001 type=navigationBars frame=[0,2274][1080,2400] visible=true flags=INSETS_ROUNDED_CORNER sideHint=BOTTOM boundingRects=null
        InsetsSource id=ed3c0000 type=statusBars frame=[0,0][1080,128] visible=true flags= sideHint=TOP boundingRects=null
`;
const BARS_API28 = `  Window #0 Window{a18ffac u0 NavigationBar}:
    mAttrs={(0,0)(fillxfill) sim={adjust=pan} ty=NAVIGATION_BAR fmt=TRANSLUCENT
    mViewVisibility=0x0 mHaveFrame=true mObscured=false
    mFrame=[0,2274][1080,2400] last=[0,2274][1080,2400]
    isOnScreen=true
    isVisible=true
  Window #1 Window{3dfc35e u0 StatusBar}:
    mFrame=[0,0][1080,63] last=[0,0][1080,63]
    isOnScreen=true
    isVisible=true
`;
const APP_API28 = `  Window #4 Window{e81f1d3 u0 app.example/app.example.MainActivity}:
    mAttrs={(0,0)(fillxfill) sim={adjust=resize} layoutInDisplayCutoutMode=always ty=BASE_APPLICATION wanim=0x10302f8
      fl=LAYOUT_IN_SCREEN LAYOUT_INSET_DECOR SPLIT_TOUCH HARDWARE_ACCELERATED DRAWS_SYSTEM_BAR_BACKGROUNDS
      pfl=FORCE_DRAW_STATUS_BAR_BACKGROUND
      vsysui=LAYOUT_STABLE LAYOUT_HIDE_NAVIGATION LAYOUT_FULLSCREEN LIGHT_STATUS_BAR LIGHT_NAVIGATION_BAR}
    mViewVisibility=0x0 mHaveFrame=true mObscured=false
    mSeq=0 mSystemUiVisibility=0x2710
`;

test("system bar frames are read from each version's format, and unread is null", () => {
  assert.deepEqual(systemBarFrames(BARS_API35), { status: [0, 0, 1080, 128], navigation: [0, 2274, 1080, 2400] });
  assert.deepEqual(systemBarFrames(BARS_API33), { status: [0, 0, 1080, 128], navigation: [0, 2337, 1080, 2400] });
  assert.deepEqual(systemBarFrames(BARS_API28), { status: [0, 0, 1080, 63], navigation: [0, 2274, 1080, 2400] });
  assert.equal(systemBarFrames(BARS_API33.replace("visible=true", "visible=false")).status, null);
  assert.equal(systemBarFrames(BARS_API28.replace(/isVisible=true\n$/, "isVisible=false\n")).status, null);
  assert.deepEqual(systemBarFrames(""), { status: null, navigation: null });
});

test("on Android 9 the appearance flags are bits of the window's systemUiVisibility", () => {
  const read = dump => windowAppearance(dump, "app.example", 28);
  assert.deepEqual(read(APP_API28), ["LIGHT_STATUS_BARS", "LIGHT_NAVIGATION_BARS"]);
  assert.deepEqual(read(APP_API28.replace("0x2710", "0x700")), []);
  assert.equal(read(APP_API28.replace(/ +mSeq=.*\n/, "")), null);
  assert.equal(read(""), null);
});

test("the volume dialog's ringer choices and the quick-settings tile are found in a UI dump", () => {
  const mute = `<node index="1" text="" resource-id="com.android.systemui:id/volume_drawer_mute" class="android.widget.FrameLayout" package="com.android.systemui" content-desc="mute" clickable="true" bounds="[930,674][1040,784]">`;
  assert.deepEqual(systemUiCentre(mute, "volume_drawer_mute"), [985, 729]);
  assert.equal(systemUiCentre(mute, "volume_drawer_normal"), null);
  const tile = `<node index="1" text="Off" resource-id="" class="android.widget.Switch" package="com.android.systemui" content-desc="Do not disturb." checkable="true" bounds="[391,378][686,656]">`;
  assert.deepEqual(quickTileIcon(tile, "Do not disturb"), [539, 448]);
  // Switched on, the name is followed by more words.
  assert.deepEqual(quickTileIcon(tile.replace("Do not disturb.", "Do not disturb., "), "Do not disturb"), [539, 448]);
  assert.equal(quickTileIcon(tile, "Airplane mode"), null);
});

test("the navigation keys' contrast is measured on the bar's pixels, smoothing left out", () => {
  const width = 100, pixels = Buffer.alloc(width * 40 * 4, 255);
  const paint = (from, to, rows, value) => {
    for (let y = 0; y < rows; y++) for (let x = from; x < to; x++) pixels.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3);
  };
  paint(10, 30, 10, 117); // a grey key: 200 pixels
  paint(40, 45, 10, 0); // 50 black pixels, too few to be a key
  const found = barContrast(pixels, width, [0, 0, width, 40]);
  assert.deepEqual([found.background, found.key], ["255,255,255", "117,117,117"]);
  assert.ok(Math.abs(found.ratio - 4.6) < 0.05);
  assert.equal(barContrast(pixels, width, [0, 0, 0, 0]), null);
});

test("R15: from Android 10 a navigation mode that cannot be switched to fails the check, older versions note it", async () => {
  const { missingNavbar } = await import("../scripts/android-window-flags.mjs");
  const overlay = "com.android.internal.systemui.navbar.gestural";
  assert.equal(missingNavbar(`[ ] ${overlay}`, overlay, 35), null);
  for (const [list, sdk, want] of [["", 35, "fail"], ["", 29, "fail"], ["", 28, "note"]]) assert.equal(missingNavbar(list, overlay, sdk), want);
});

test("the clipboard is read only when asked; anything but a text is empty", async () => {
  const calls = [];
  let answer = { text: "12.34" };
  fakePage(async command => { calls.push(command); return command === "android_clipboard_text" ? answer : INSETS; });
  startNative();
  await tick();
  assert.ok(!calls.includes("android_clipboard_text"), "not at start");
  assert.equal(await clipboardText(), "12.34");
  for (answer of [{ text: 5 }, {}, null]) assert.equal(await clipboardText(), "");
  for (const invoke of [undefined, () => Promise.reject(new Error("denied"))]) {
    fakePage(invoke);
    assert.equal(await clipboardText(), "");
  }
});

test("the plugin hands out plain text only, cut short, on demand", () => {
  const kotlin = file("src-tauri/android/src/main/java/ShellPlugin.kt");
  assert.equal(kotlin.match(/CLIPBOARD_SERVICE/g).length, 1);
  const read = kotlin.slice(kotlin.indexOf("fun clipboardText(")).split("\n    }")[0];
  assert.match(read, /hasMimeType\("text\/\*"\)/);
  assert.match(read, /getItemAt\(0\)\?\.text\?/);
  assert.match(read, /\.trim\(\)\.take\(64\)/);
  assert.doesNotMatch(kotlin, /coerceToText|addPrimaryClipChangedListener|Log\.|Logger\./);
  assert.match(file("src-tauri/src/mobile/shell.rs"), /call\(shell, "clipboardText", json!\(\{\}\)\)/);
});

// A class renamed in the app would leave the device check waiting for nothing.
test("every class the device check looks for is in the app's sources, and the old money form is not looked for", () => {
  const script = file("scripts/android-native-check.mjs");
  const sources = ["ui", "public"].flatMap(folder => readdirSync(new URL(`../${folder}`, import.meta.url), { recursive: true })
    .filter(name => /\.(jsx?|css|html)$/.test(name) && !/vendor|^core\.js$|^ui[\\/]/.test(name))
    .map(name => file(`${folder}/${name}`))).join("\n");
  const classes = [...new Set([...script.matchAll(/\.((?:ll|kit)-[a-z]+(?:-[a-z]+)*)/g)].map(match => match[1]))];
  assert.ok(classes.length > 8, classes.join(" "));
  for (const name of classes) {
    // kit-tab-bar style names are written whole or built as `kit-key-${variant}`.
    const built = name.startsWith("kit-key-") && sources.includes("kit-key-${variant}");
    assert.ok(built || new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(sources), name);
  }
  assert.doesNotMatch(script, /#moneySheetRoot|data-money-add|data-picker-btn|data-money-amount|data-money-paste/);
  assert.match(script, /import \{ DRAFT_KEY \} from "\.\.\/ui\/android\/capture\/money-draft\.js"/);
});
