// Checks the native shell on a booted emulator that already has the app installed (debug or test-signed build,
// its WebView open to debugging). It starts no emulator. The system settings it changes are put back at the end.
//   node scripts/android-native-check.mjs [R7 R8 R15 R33 bars paste paste-panel draft taps recreate]
// R33, draft and taps press keys through the touch screen driver, which needs `adb root` and a portrait screen: a
// device without root has those reported as not checked, which fails the run.
// One change of `recreate` by itself: density, fontScale, fontWeight or colours.
// `replaced` runs only when named, on a probe build whose manifest leaves a display size change to the system, so
// that the Activity really is replaced.
// env: ADB or ANDROID_HOME, APP_ID (default: the test id), OUT (folder for screenshots).
// Runs from Android 9. What a version does not have is printed as `note`, which is not a pass.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draftKey } from "../ui/android/drafts.js";
import { ANDROID_TEST_ID } from "./android-manifest.mjs";
import { barContrast, missingNavbar, quickTileIcon, systemBarFrames, systemUiCentre, windowAppearance } from "./android-window-flags.mjs";

const ADB = process.env.ADB || join(process.env.ANDROID_HOME || "", "platform-tools", "adb");
const APP = process.env.APP_ID || ANDROID_TEST_ID;
const OUT = process.env.OUT;
const TOTAL_TIMEOUT = 30 * 60_000;
const NAVBAR = "com.android.internal.systemui.navbar.";
const DND = { 0: "off", 1: "priority", 2: "none", 3: "alarms" };
const RINGER = { 0: "SILENT", 1: "VIBRATE", 2: "NORMAL" };
const DRAFT_KEY = draftKey("money");
const THEME = "theme_customization_overlay_packages";

const adb = (...args) => execFileSync(ADB, args, { maxBuffer: 64e6, timeout: 60_000 });
const sh = command => adb("shell", command).toString().trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const failures = [];
const expect = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
};
const near = (a, b) => Math.abs(a - b) <= 2;
let notes = 0;
const note = message => {
  notes += 1;
  console.log(`note ${message}`);
};
const SDK = Number(sh("getprop ro.build.version.sdk"));

// One forwarded port to the page's debugger, made again only for a new app process or when it stops answering.
let port, forwarded; // forwarded: the pid the port leads to
function dropForward() {
  // A remove that fails has nothing left to remove: adb drops forwards itself when adbd or the device goes.
  if (port) try { adb("forward", "--remove", `tcp:${port}`); } catch { /* already gone */ }
  port = forwarded = undefined;
}

async function debuggerUrl() {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const pid = sh(`pidof ${APP}`).split(" ")[0];
      if (pid !== forwarded) {
        dropForward();
        port = adb("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`).toString().trim();
        forwarded = pid;
      }
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(5000) })).json();
      return pages.find(page => page.type === "page").webSocketDebuggerUrl;
    } catch (error) {
      dropForward();
      if (attempt === 2) throw error;
    }
  }
}

async function js(expression, userGesture = false) {
  const socket = new WebSocket(await debuggerUrl());
  let timer;
  try {
    const answer = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`page did not answer: ${expression}`)), 10_000);
      socket.onerror = () => reject(new Error("debug socket failed"));
      socket.onclose = () => reject(new Error("page closed"));
      socket.onopen = () => socket.send(JSON.stringify({
        id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true, userGesture },
      }));
      socket.onmessage = event => {
        const data = JSON.parse(event.data);
        if (data.id === 1) resolve(data.result);
      };
    });
    if (answer.exceptionDetails) {
      throw new Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
    }
    return answer.result.value;
  } finally {
    clearTimeout(timer);
    socket.close();
  }
}

// The raw command, not ui/android/native.js: that one swallows failures.
const invoke = (command, args = {}) =>
  js(`window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);

// Gives up quietly: the expect() that follows says what is wrong.
const soon = (what, check, ms = 5000) => until(what, check, ms).catch(() => {});

// Waits until two readings in a row are the same.
function steady(read, ms) {
  let last;
  return soon("a steady page", async () => {
    const previous = last;
    last = JSON.stringify(await read());
    return last === previous;
  }, ms);
}

async function until(what, check, ms = 30_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      if (await check()) return true;
    } catch (error) { last = error; }
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

async function restart() {
  sh(`am force-stop ${APP}`);
  sh(`am start -W -n ${APP}/.MainActivity`);
  await ready();
}

// Started up: the page scripts ran and the native insets arrived. A fresh install stops on the welcome screens,
// which none of the checks can use: that is said at once.
async function ready() {
  let welcome = false;
  await until("the page", async () => (welcome = await js(`!!document.querySelector("main.welcome")`))
    || js(`document.readyState === "complete" && !!window.__TAURI__ && !!window.LifeLedgerTodayWidgets
    && !!document.querySelector("#homeDayNote") && !!document.documentElement.style.getPropertyValue("--ll-safe-top")`), 60_000);
  if (welcome) throw new Error("the app shows the welcome screens: finish the first run on the device first, then run this again");
  await js(`document.querySelector("[data-tc-onboard-dismiss]")?.click()`);
  await steady(() => js("[innerWidth, innerHeight, document.body.scrollHeight]"));
}

function shot(name) {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${name}.png`), adb("exec-out", "screencap", "-p"));
}

function saveSettings() {
  return {
    navbar: sh("cmd overlay list").split("\n").map(line => line.trim())
      .find(line => line.startsWith("[x]") && line.includes(NAVBAR))?.slice(3).trim(),
    ringer: sh("settings get global mode_ringer"),
    zen: sh("settings get global zen_mode"),
    autoRotate: sh("settings get system accelerometer_rotation"),
    rotation: sh("settings get system user_rotation"),
    fontScale: sh("settings get system font_scale"),
    density: sh("wm density").match(/Override density: (\d+)/)?.[1] ?? "reset",
    haptics: sh("settings get system haptic_feedback_enabled"),
    fontWeight: sh("settings get secure font_weight_adjustment"),
    theme: sh(`settings get secure ${THEME}`),
    night: sh("cmd uimode night 2>&1").match(/Night mode: (\w+)/)?.[1],
    media: mediaVolume(),
  };
}

const volume = () => (SDK >= 30 ? "cmd media_session volume" : "media volume");
const mediaVolume = () => sh(`${volume()} --stream 3 --get 2>&1`).match(/volume is (\d+)/)?.[1];

const put = (table, name, value) =>
  (value === "null" ? `settings delete ${table} ${name}` : `settings put ${table} ${name} '${value}'`);

const hasVibrator = () => !/mHasVibrator=false/.test(sh("dumpsys audio"));

// `cmd audio set-ringer-mode` is only on newer versions. Elsewhere the volume dialog's own ringer button is tapped,
// which is what gives a real "silent" without Do Not Disturb. Either way the ringer mode is read back: not set is red.
const RINGER_CODE = Object.fromEntries(Object.entries(RINGER).map(([code, name]) => [name, code]));
let ringerButtons;
// `uiautomator dump` fails now and then ("null root node") and would leave the last file behind: remove it first and
// try again. An empty answer is an element not found, which the caller reports.
const uiDump = (options = "--windows") => {
  for (let i = 0; i < 3; i++) {
    const xml = sh(`rm -f /sdcard/ll-ui.xml; uiautomator dump ${options} /sdcard/ll-ui.xml >/dev/null 2>&1; cat /sdcard/ll-ui.xml 2>/dev/null || true`);
    if (xml.includes("<hierarchy")) return xml;
    sh("sleep 1");
  }
  return "";
};
const openVolume = "input keyevent KEYCODE_VOLUME_UP; sleep 0.7";

function findRingerButtons() {
  sh(openVolume);
  const toggle = systemUiCentre(uiDump(), "volume_new_ringer_active_icon_container");
  if (!toggle) throw new Error("the ringer button is not in the volume dialog");
  sh(`sleep 3; ${openVolume}; input tap ${toggle.join(" ")}; sleep 0.7`);
  const drawer = uiDump();
  const items = Object.fromEntries(Object.entries({ NORMAL: "normal", VIBRATE: "vibrate", SILENT: "mute" })
    .map(([mode, id]) => [mode, systemUiCentre(drawer, `volume_drawer_${id}`)]));
  if (Object.values(items).some(item => !item)) throw new Error("the ringer choices are not in the volume dialog");
  sh("sleep 3.5"); // the dialog closes by itself
  return { toggle, items };
}

// Android 9's dumps do not show the volume dialog. Its ringer button sits 40dp from the right edge and 142.5dp above
// the middle of the screen, and each tap goes to the next mode.
function tapRingerCycle(mode) {
  const [width, height] = sh("wm size").match(/(\d+)x(\d+)\s*$/).slice(1).map(Number);
  const dp = Number(sh("wm density").match(/(\d+)\s*$/)[1]) / 160;
  for (let i = 0; i < 3 && sh("settings get global mode_ringer") !== RINGER_CODE[mode]; i++) {
    sh(`${openVolume}; input tap ${Math.round(width - 40 * dp)} ${Math.round(height / 2 - 142.5 * dp)}; sleep 3.5`);
  }
}

async function setRinger(mode) {
  if (/set-ringer-mode/.test(sh("cmd audio help 2>&1 || true"))) {
    sh(`cmd audio set-ringer-mode ${mode}`);
  } else if (sh("settings get global mode_ringer") !== RINGER_CODE[mode] && SDK < 30) {
    tapRingerCycle(mode);
  } else if (sh("settings get global mode_ringer") !== RINGER_CODE[mode]) {
    ringerButtons ||= findRingerButtons();
    const { toggle, items } = ringerButtons;
    sh(`${openVolume}; input tap ${toggle.join(" ")}; sleep 0.8; input tap ${items[mode].join(" ")}; sleep 3.5`);
  }
  await soon(`ringer ${mode}`, () => sh("settings get global mode_ringer") === RINGER_CODE[mode]);
  const now = sh("settings get global mode_ringer");
  if (now !== RINGER_CODE[mode]) throw new Error(`could not set the ringer to ${mode} (mode_ringer is ${now})`);
}

// Android 9 has no shell command for Do Not Disturb: its quick-settings tile is tapped instead.
async function setDnd(mode) {
  const answer = sh(`cmd notification set_dnd ${mode} 2>&1 || true`); // Android 9 exits with an error
  if (!/Unknown command/.test(answer)) return;
  if ((sh("settings get global zen_mode") === "0") === (mode === "off")) return;
  sh("cmd statusbar expand-settings; sleep 2");
  const tile = quickTileIcon(uiDump(""), "Do not disturb");
  if (tile) sh(`input tap ${tile.join(" ")}; sleep 2`);
  sh("cmd statusbar collapse; sleep 1");
  const zen = sh("settings get global zen_mode");
  if ((zen === "0") !== (mode === "off")) throw new Error(`could not set Do Not Disturb to ${mode} (zen_mode is ${zen})`);
}

async function restoreSettings(saved) {
  const system = (name, value) => put("system", name, value);
  const commands = [
    saved.navbar && `cmd overlay enable-exclusive --category ${saved.navbar}`,
    SDK < 31 && saved.night && `cmd uimode night ${saved.night}`,
    system("user_rotation", saved.rotation),
    system("accelerometer_rotation", saved.autoRotate),
    system("font_scale", saved.fontScale),
    `wm density ${saved.density}`,
    system("haptic_feedback_enabled", saved.haptics),
    put("secure", "font_weight_adjustment", saved.fontWeight),
    put("secure", THEME, saved.theme),
  ];
  const run = command => {
    try { sh(command); } catch (error) { console.error(`could not restore: ${command}: ${error.message}`); }
  };
  commands.filter(Boolean).forEach(run);
  try {
    await setDnd("off");
    if (RINGER[saved.ringer]) await setRinger(RINGER[saved.ringer]);
    await setDnd(DND[saved.zen] ?? "off");
  } catch (error) { console.error(`could not restore the ringer or Do Not Disturb: ${error.message}`); }
  if (saved.media && mediaVolume() !== saved.media) run(`${volume()} --stream 3 --set ${saved.media}`);
}

const bounds = () => js(`[innerWidth, innerHeight, document.documentElement.getAttribute("style")]`);

// Turns the device under the running page and waits for the page to follow.
const rotate = async value => {
  sh("settings put system accelerometer_rotation 0");
  sh(`settings put system user_rotation ${value}`);
  await soon("the rotation", () => js(`innerWidth > innerHeight === ${value === 1}`));
  await steady(bounds);
};

// Before Android 11 only the windows section, asked for by itself, has the bars' frames.
const windowDump = () => sh(SDK < 30 ? "dumpsys window windows" : "dumpsys window");

// What the system itself says the bars measure, in CSS pixels.
async function systemBars() {
  const dump = windowDump();
  const ratio = await js("devicePixelRatio");
  const frames = systemBarFrames(dump);
  const size = bar => {
    if (!frames[bar]) throw new Error(`not read: no visible ${bar} bar in dumpsys window`);
    const [left, top, right, bottom] = frames[bar];
    return { left, width: (right - left) / ratio, height: (bottom - top) / ratio };
  };
  return { status: size("status"), navigation: size("navigation") };
}

async function checkInsets(label) {
  const { status, navigation } = await systemBars();
  const insets = await invoke("android_insets");
  const css = await js(`(() => { const style = document.documentElement.style; return {
    top: parseFloat(style.getPropertyValue("--ll-safe-top")), bottom: parseFloat(style.getPropertyValue("--mobile-nav-safe-bottom")),
  }; })()`);
  expect(near(insets.top, status.height), `${label}: top ${insets.top} is the status bar height ${status.height}`);
  if (navigation.width > navigation.height) {
    expect(near(insets.bottom, navigation.height), `${label}: bottom ${insets.bottom} is the navigation bar ${navigation.height}`);
  } else {
    const side = navigation.left > 0 ? "right" : "left";
    expect(insets[side] >= navigation.width - 2, `${label}: ${side} ${insets[side]} clears the navigation bar ${navigation.width}`);
  }
  expect(near(css.top, insets.top) && near(css.bottom, insets.bottom),
    `${label}: the page has the same values (${css.top}, ${css.bottom})`);
  shot(label);
}

const noteField = `document.querySelector("#homeDayNote")`;
const keyboardShown = () => /mInputShown=true/.test(sh("dumpsys input_method"));

// The middle of the element an expression finds, in screen pixels (the page is edge to edge).
const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
async function centre(element) {
  await until(element, () => js(`!!(${element})`), 10_000);
  await steady(() => js(`(${element}).getBoundingClientRect().top`));
  return js(`(() => { const r = (${element}).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2].map(value => Math.round(value * devicePixelRatio)); })()`);
}
const tap = async element => sh(`input tap ${(await centre(element)).join(" ")}`);

// Whether an element can be seen and tapped: inside the page less the bars named, and on top at its middle.
const inView = (element, { top = 0, bottom = 0, left = 0, right = 0 } = {}) => js(`(() => { const node = ${element};
  if (!node) return { ok: false, missing: true };
  const r = node.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: innerHeight, width: innerWidth,
    ok: r.height > 0 && r.top >= ${top} - 1 && r.bottom <= innerHeight - ${bottom} + 1
      && r.left >= ${left} - 1 && r.right <= innerWidth - ${right} + 1
      && node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; })()`);

// Taps a field into focus and returns the page as it was just before.
async function openKeyboard(field = noteField) {
  // Today's note is put low on the screen, where the keyboard will be, but clear of a bar at the bottom edge.
  await js(field === noteField ? `scrollBy({ top: ${field}.getBoundingClientRect().top - innerHeight * 0.65, behavior: "instant" })`
    : `(${field}).scrollIntoView({ block: "nearest" })`);
  await steady(() => js(`(${field}).getBoundingClientRect().top`));
  const before = await js("({ height: innerHeight })");
  await tap(field);
  await until("the keyboard", keyboardShown, 15_000);
  await soon("the page to shrink", async () => await js("innerHeight") < before.height);
  await steady(() => js(`[innerHeight, (${field}).getBoundingClientRect().top]`));
  return before;
}

// button: another element that has to stay in sight with the keyboard up.
async function checkKeyboard(label, field = noteField, button) {
  const before = await openKeyboard(field);
  const { keyboard } = await invoke("android_insets");
  const after = await inView(field);
  const focused = await js(`document.activeElement === (${field})`);
  expect(focused && keyboard > 0, `${label}: the field has focus and the keyboard is ${keyboard} high`);
  expect(near(after.height, before.height - keyboard),
    `${label}: the page shrank once by the keyboard (${before.height} -> ${after.height})`);
  expect(after.ok, `${label}: the field is visible and uncovered (${after.top}..${after.bottom} of ${after.height})`);
  if (button) {
    const seen = await inView(button);
    expect(seen.ok, `${label}: the main key stays in sight above the keyboard (${seen.top}..${seen.bottom} of ${seen.height})`);
  }
  shot(`${label}-keyboard`);
  sh("input keyevent 4"); // hides the keyboard only
  await until("the keyboard to hide", () => !keyboardShown(), 15_000);
  await soon("the full height", async () => near(await js("innerHeight"), before.height));
  expect(near(await js("innerHeight"), before.height), `${label}: the page is full height again`);
}

// The capture panel (TKT-06).
const PANEL = ".ll-money-sheet";
const PICKER = ".ll-picker-sheet";
const PANEL_NOTE = find(`${PANEL} .ll-money-note input`);
const MAIN_KEY = find(`${PANEL} .kit-key-confirm`);
const amountShown = () => js(`document.querySelector("${PANEL} .ll-money-number")?.textContent.replace(",", ".") ?? null`);
// A calculator key by its face; "." is "," in German.
const keyFor = face => `[...document.querySelectorAll("${PANEL} .ll-money-keys [data-kit=key]")]
  .find(key => ${face === "." ? "/^[.,]$/" : `/^${face}$/`}.test(key.textContent.trim()))`;
const typeKeys = async faces => {
  for (const face of faces) {
    await js(`(${keyFor(face)}).click()`);
    await sleep(100);
  }
};

const clearAmount = () => js(`(async () => { for (let i = 0; i < 6; i++) {
  document.querySelector('${PANEL} [data-money-key="back"]').click(); await new Promise(done => setTimeout(done, 30)); } })()`);

// Touches written into the touch screen's driver (multi-touch protocol B), as a finger makes them. Not `input tap`: its
// pointer has no type, which the library takes for a screen reader. The events of one step are built here, pushed as a
// file and `cat` into the device, so that the time between two steps is the `sleep` asked for and little more.
let rooted = false, screen, touchDir;
const TOUCH_FILES = "/data/local/tmp/ll-touch";

// To be called with the panel open. null, with the failure recorded, when the device gives no root.
async function touchScreen(what) {
  screen ||= await openTouchScreen();
  if (!screen) expect(false, `${what}: NOT checked: \`adb root\` gives no root here, and the touch screen driver needs it`);
  return screen;
}

async function openTouchScreen() {
  if (sh("id -u") !== "0") {
    adb("root"); // restarts adbd, which drops the forwarded port; it exits 0 also where it refuses
    await sleep(2000);
    adb("wait-for-device");
    dropForward();
    if (sh("id -u") !== "0") return null;
    rooted = true;
  }
  const devices = sh("getevent -pl").split(/^add device \d+: /m).slice(1).map(block => ({
    path: block.split(/\s/)[0],
    max: code => Number(block.match(new RegExp(`${code}\\b.*?max (\\d+)`))?.[1]),
  })).filter(device => device.max("ABS_MT_POSITION_X") && device.max("ABS_MT_POSITION_Y"));
  const [width, height] = [...sh("wm size").matchAll(/(\d+)x(\d+)/g)].pop().slice(1).map(Number);
  // struct input_event: a timeval, which the kernel fills in itself, then type, code and value.
  const size = sh("getprop ro.product.cpu.abi").includes("64") ? 24 : 16;
  touchDir ||= mkdtempSync(join(tmpdir(), "ll-touch-"));
  const pushed = new Map(); // bytes -> the command that writes them
  sh(`mkdir -p ${TOUCH_FILES}`);
  const driver = device => {
    const write = list => {
      const bytes = Buffer.alloc(size * list.length);
      list.forEach(([type, code, value], i) => {
        bytes.writeUInt16LE(type, size * (i + 1) - 8);
        bytes.writeUInt16LE(code, size * (i + 1) - 6);
        bytes.writeInt32LE(value, size * (i + 1) - 4);
      });
      const key = `${device.path} ${bytes.toString("hex")}`;
      if (!pushed.has(key)) {
        const name = `${pushed.size}.bin`;
        writeFileSync(join(touchDir, name), bytes);
        adb("push", join(touchDir, name), `${TOUCH_FILES}/${name}`);
        pushed.set(key, `cat ${TOUCH_FILES}/${name} > ${device.path}`);
      }
      return pushed.get(key);
    };
    const extra = (code, name, value) => (device.max(name) ? [[3, code, value]] : []);
    // EV_ABS 3: slot 47, tracking id 57, x 53, y 54, pressure 58, touch major 48. EV_KEY 1: BTN_TOUCH 330. EV_SYN 0.
    const down = (slot, [x, y]) => write([[3, 47, slot], [3, 57, 100 + slot],
      [3, 53, Math.round(x * device.max("ABS_MT_POSITION_X") / width)], [3, 54, Math.round(y * device.max("ABS_MT_POSITION_Y") / height)],
      ...extra(58, "ABS_MT_PRESSURE", Math.ceil(device.max("ABS_MT_PRESSURE") / 2)), ...extra(48, "ABS_MT_TOUCH_MAJOR", 5),
      [1, 330, 1], [0, 0, 0]]);
    const up = (slot, last = true) => write([[3, 47, slot], [3, 57, -1], ...(last ? [[1, 330, 0]] : []), [0, 0, 0]]);
    return { down, up, tap: at => `${down(0, at)}; sleep 0.05; ${up(0)}` };
  };
  // Several devices take positions on an emulator: the one whose tap reaches the page is the screen's.
  const at = await centre(keyFor("4"));
  await js(`window.llProbe = 0; addEventListener("pointerdown", event => { if (event.pointerType === "touch") window.llProbe++; }, true)`);
  for (const device of devices) {
    const found = driver(device);
    sh(found.tap(at));
    await sleep(700);
    if (await js("window.llProbe > 0")) {
      await clearAmount();
      return found;
    }
  }
  throw new Error(`no touch reached the page through ${devices.map(device => device.path).join(", ") || "any device"} (portrait only)`);
}

// One request on the drafts database (ui/android/drafts.js): its result, or null when there is none.
const drafts = (mode, call) => js(`new Promise((resolve, reject) => {
  const open = indexedDB.open("life-ledger-drafts", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("drafts");
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result, transaction = db.transaction("drafts", "${mode}");
    const request = transaction.objectStore("drafts").${call}(${JSON.stringify(DRAFT_KEY)});
    transaction.oncomplete = () => { db.close(); resolve(request.result ?? null); };
    transaction.onabort = () => { db.close(); reject(transaction.error); };
  };
})`);

// The "+" of the bottom bar, over whatever page is shown. A draft left by an earlier check is dropped first.
async function openPanel({ keepDraft = false } = {}) {
  if (!keepDraft) await drafts("readwrite", "delete");
  await click(".ll-android-nav [data-kit=add]");
  await until("the capture panel", () => js(`!!document.querySelector("${PANEL}")`), 10_000);
  await js(`document.querySelector("${PANEL} .ll-segmented [data-key=money]")?.click()`);
  await until("the money form", () => js(`!!document.querySelector("${PANEL} .ll-money-keys")`), 10_000);
  await steady(() => js(`document.querySelector("${PANEL}").getBoundingClientRect().top`));
}

// Back (R7). Layers: the category list, the capture panel, and "not on Today".
const BACK = "input keyevent 4";
const layersOpen = () => js(`[!!document.querySelector("${PICKER}"), !!document.querySelector("${PANEL}"),
  document.body.dataset.activeView !== "today"].filter(Boolean).length`);
const inFront = () => (sh("dumpsys activity activities").match(/ResumedActivity[=:][^\n]*? ([\w.]+)\//)?.[1] ?? "") === APP;
const pid = () => sh(`pidof ${APP} || true`);
const click = async selector => {
  const found = `document.querySelector(${JSON.stringify(selector)})`;
  await until(selector, () => js(`!!${found}`), 10_000);
  await js(`${found}.click()`);
  await sleep(200);
};

// One Back press: waits for a layer to close, then a moment more, so that closing two is seen too.
async function pressBack(left) {
  sh(BACK);
  await soon("a layer to close", async () => await layersOpen() <= left);
  await sleep(500);
  return layersOpen();
}

const MONEY_TAB = ".ll-android-nav .kit-tab:nth-child(2)";

// The steps of #107 on the capture panel: the Money page, the panel, its category list. Opened from script, so
// nothing is touched.
async function openMoneyLayers() {
  await click(MONEY_TAB);
  await openPanel();
  await click(`${PANEL} .ll-money-category`);
  await until("the category list", () => js(`!!document.querySelector("${PICKER} [data-kit=row]")`), 10_000);
  await steady(bounds);
  if (keyboardShown()) await hideKeyboard(); // checked on its own below
  expect(await layersOpen() === 3, `R7: three layers are open (${await layersOpen()})`);
}

async function hideKeyboard() {
  sh(BACK);
  await soon("the keyboard to hide", () => !keyboardShown());
  await steady(bounds);
}

async function leaves(label) {
  await soon("the listener to go", () => js("!window.lifeLedgerBack"));
  await sleep(300);
  const was = inFront();
  sh(BACK);
  await soon("the app to leave", () => !inFront());
  expect(was && !inFront(), `R7: ${label}: Back on Today leaves the app (in front before: ${was})`);
}

async function backOneByOne() {
  await restart();
  await openMoneyLayers();
  const process = pid();
  for (const left of [2, 1, 0]) {
    const open = await pressBack(left);
    expect(inFront() && pid() === process, `R7: #107: the app stays in front, pid ${process} -> ${pid()}`);
    expect(open === left, `R7: #107: one press closes one layer (${open} left, want ${left})`);
  }
  await leaves("#107");
}

async function backInARow(label, command) {
  await restart();
  await openMoneyLayers();
  const process = pid();
  sh(command);
  await soon("the layers to close", async () => await layersOpen() === 0, 10_000);
  await sleep(500);
  expect(inFront() && pid() === process, `R7: ${label}: the app stays in front, pid ${process} -> ${pid()}`);
  expect(await layersOpen() === 0, `R7: ${label}: all three layers closed (${await layersOpen()} left)`);
  shot(`R7-${label}`);
  await leaves(label);
}

async function backWithKeyboard() {
  await restart();
  await click(MONEY_TAB);
  await openPanel();
  await tap(PANEL_NOTE);
  await until("the keyboard", keyboardShown, 15_000);
  await steady(bounds);
  const before = await layersOpen();
  await hideKeyboard();
  await sleep(500);
  expect(!keyboardShown() && await layersOpen() === before && before === 2,
    `R7: the first press only hides the keyboard (${await layersOpen()} layers, ${before} before)`);
}

async function backAfterReload() {
  const reload = async () => {
    await restart();
    await openMoneyLayers();
    await js("window.llBeforeReload = true; location.reload()");
    await until("the reload", () => js("!window.llBeforeReload"), 60_000);
    await ready();
  };
  await reload();
  await leaves("reload with layers open");
  await reload();
  await openMoneyLayers();
  for (const left of [2, 1, 0]) await pressBack(left);
  expect(inFront() && await layersOpen() === 0, "R7: after a reload each press still closes a layer");
  await leaves("after closing them again");
}

// The system's own list of vibrations is the only trace a haptic leaves; a device without a vibrator has none.
async function checkHapticRecords(types) {
  if (SDK < 31 ? !hasVibrator() : !sh("cmd vibrator_manager list || true")) {
    note("R8: no vibrator on this device, so whether anything is felt is NOT checked (names: tests/android-native.test.mjs)");
    return;
  }
  sh("settings put system haptic_feedback_enabled 1");
  const records = () => sh(`dumpsys ${SDK < 31 ? "vibrator" : "vibrator_manager"}`).split(APP).length - 1;
  const before = records();
  for (const kind of types) await invoke("android_haptic", { kind });
  // Android 9 has no constant for CONFIRM, REJECT or the gesture threshold: the plugin skips them there.
  await soon("the records", () => records() > before, 3000);
  const after = records();
  expect(after > before, `R8: the system recorded the app's haptics (${before} -> ${after} mentions)`);
}

// Settings changed while the app is in the background, with the capture panel open and an amount typed on its keys.
// The panel and the amount must still be there, Back must still close one layer per press, and the page must look as
// it would after a cold start with the same settings.
// What shows that the system's look did change: its accent colour, or before Android 12, which has none, its
// configuration.
const accent = () => sh(SDK >= 31 ? "cmd overlay lookup android android:color/system_accent1_500" : "am get-config");
const CHANGES = {
  density: () => `wm density ${Math.round(Number(sh("wm density").match(/(\d+)\s*$/)[1]) * 1.15)}`,
  fontScale: () => "settings put system font_scale 1.3",
  fontWeight: () => "settings put secure font_weight_adjustment 300",
  // New system colours, as a new wallpaper brings them. An Android 15 emulator keeps the page. Android 12 to 14 are
  // not verified: where the Activity is recreated, the page checks are red and the rest checks the reconnection.
  // Android 9 takes nothing from the wallpaper: the system's dark mode is the change of the same kind it has.
  colours: () => (SDK < 31 ? "cmd uimode night yes" : `settings put secure ${THEME} '${JSON.stringify({
    "android.theme.customization.color_source": "preset",
    "android.theme.customization.system_palette": "B3261E",
    "android.theme.customization.accent_color": "B3261E",
    "android.theme.customization.theme_style": "VIBRANT",
  })}'`),
};

async function openTypedPanel() {
  await click(MONEY_TAB);
  await openPanel();
  await typeKeys("12.34");
  await js("window.llSamePage = true");
  const typed = await amountShown();
  expect(typed === "12.34", `the panel shows the amount typed on its keys (${typed})`);
}

// A fixed line of text as the page draws it now.
const look = () => js(`(() => { const line = document.body.appendChild(document.createElement("span"));
  line.style.cssText = "position:absolute;white-space:nowrap;font:400 16px/1.5 sans-serif";
  line.textContent = "Hamburgefonstiv 0123456789";
  const { width, height } = line.getBoundingClientRect(); line.remove();
  return { width, height, ratio: devicePixelRatio }; })()`);
const sameLook = (a, b) => Object.keys(a).every(key => Math.abs(a[key] - b[key]) <= a[key] * 0.01);

// Does something while the app is in the background and brings it back. `applied` tells when a change that the
// system makes on its own time is through.
async function away(change, applied) {
  sh("input keyevent 3"); // Home
  await soon("the app to leave", () => !inFront());
  await change();
  if (applied) await soon("the change", applied, 15_000);
  await sleep(1000); // the system hands the new configuration out
  sh(`am start -W -n ${APP}/.MainActivity`);
  await ready();
  await steady(async () => [await look(), await bounds()]);
}

// The page's full size, read with no keyboard up. A page that kept its old size after a change differs from a
// cold one here.
const pageSize = () => js("({ pageWidth: innerWidth, pageHeight: innerHeight })");

async function checkChange(name, saved) {
  await restart();
  const before = { ...await look(), ...await pageSize() };
  await openTypedPanel();
  const process = pid();
  const colour = name === "colours" && accent();
  await away(() => sh(CHANGES[name]()), colour && (() => accent() !== colour));
  const changed = await look();
  if (name === "colours") expect(accent() !== colour, `${name}: the system colours did change (otherwise nothing is tested)`);
  expect(pid() === process, `${name}: the same process`);
  const samePage = await js("window.llSamePage === true");
  expect(samePage, `${name}: the page was not reloaded`);
  const kept = await amountShown();
  expect(kept === "12.34", `${name}: the panel and the typed amount are still there (${kept})`);
  if (!samePage) await openTypedPanel(); // Back has to work on the new page too
  if (keyboardShown()) await hideKeyboard();
  // Read before the keyboard check: opening the keyboard resizes the page and would hide a stale size.
  Object.assign(changed, await pageSize());
  await checkKeyboard(name, PANEL_NOTE, MAIN_KEY);
  for (const left of [1, 0]) {
    const open = await pressBack(left);
    expect(inFront() && pid() === process && open === left, `${name}: one press closes one layer (${open} left, want ${left})`);
  }
  await checkInsets(name);

  if (name === "fontScale") {
    expect(Math.abs(changed.width / before.width - 1.3) <= 0.05,
      `${name}: the text grew with the font size (${before.width} -> ${changed.width})`);
  }
  await restart(); // cold, with the setting still changed
  const cold = { ...await look(), ...await pageSize() };
  expect(sameLook(cold, changed), `${name}: as after a cold start (${JSON.stringify(changed)} vs ${JSON.stringify(cold)})`);
  await js("window.llSamePage = true");
  await away(() => restoreSettings(saved), colour && (() => accent() === colour));
  expect(await js("window.llSamePage === true"), `${name}: the page was not reloaded by restoring`);
  const restored = { ...await look(), ...await pageSize() };
  expect(sameLook(before, restored),
    `${name}: back to how it was once restored (${JSON.stringify(before)} vs ${JSON.stringify(restored)})`);
  if (name === "density") await checkInFront(before, changed, saved);
}

// The display size changed with the app in front (quick settings, a split screen), then with the keyboard up.
async function checkInFront(before, changed, saved) {
  const now = async () => ({ ...await look(), ...await pageSize() });
  const follows = async (label, want) => {
    await soon("the page to follow", async () => sameLook(want, await now()), 10_000);
    const got = await now();
    expect(sameLook(want, got), `${label} (${JSON.stringify(want)} vs ${JSON.stringify(got)})`);
  };
  sh(CHANGES.density());
  await follows("density: changed in front, as after a cold start", changed);
  await restoreSettings(saved);
  await follows("density: restored in front", before);

  await openKeyboard();
  sh(CHANGES.density());
  await sleep(1000); // the system hands the new configuration out
  const expected = async () => changed.pageHeight - (await invoke("android_insets")).keyboard;
  await soon("the page to follow", async () => near(await js("innerHeight"), await expected()), 10_000);
  await steady(bounds);
  const height = await js("innerHeight"), want = await expected();
  expect(near(height, want), `density: changed with the keyboard up, the page is ${height} high, want ${want}`);
  if (keyboardShown()) await hideKeyboard();
}

async function checkChanges(names = Object.keys(CHANGES)) {
  const saved = saveSettings();
  for (const name of names) {
    if (SDK < 31 && name === "fontWeight") {
      note("fontWeight: not on this version");
      continue;
    }
    if (SDK < 31 && name === "colours") note("colours: system colours are not on this version; system dark mode is changed instead");
    try {
      await checkChange(name, saved);
    } catch (error) {
      expect(false, `${name}: ${error.message}`);
    } finally {
      await restoreSettings(saved);
    }
  }
}

// The app's own name for its Activity object. The system's ActivityRecord stays the same through a relaunch.
const activityObject = () => sh(`dumpsys activity ${APP}/.MainActivity`).match(/Local Activity ([0-9a-f]+)/)?.[1];

async function checkReplaced() {
  const saved = saveSettings();
  try {
    await restart();
    const process = pid();
    const first = activityObject();
    await js("window.llSamePage = true");
    await away(() => sh(CHANGES.density()));
    const now = activityObject();
    expect(first && now && now !== first, `replaced: a new Activity object (${first} -> ${now}; needs the probe build)`);
    expect(!await js("window.llSamePage === true"), "replaced: the page was loaded again");
    expect(inFront() && pid() === process, `replaced: in front, pid ${process} -> ${pid()}`);
    await checkKeyboard("replaced");
    await checkInsets("replaced");
    await openTypedPanel();
    for (const left of [1, 0]) {
      const open = await pressBack(left);
      expect(inFront() && pid() === process && open === left, `replaced: one press closes one layer (${open} left, want ${left})`);
    }
    await leaves("replaced");
  } finally {
    await restoreSettings(saved);
  }
}

// The flags say which icons were asked for; on Android 9 the pixels say whether the keys can be seen.
function checkKeyContrast(theme) {
  const raw = adb("exec-out", "screencap");
  const width = raw.readUInt32LE(0), height = raw.readUInt32LE(4);
  const frame = systemBarFrames(windowDump()).navigation;
  const found = frame && barContrast(raw.subarray(raw.length - width * height * 4), width, frame);
  if (!found) return expect(false, `bars: ${theme} page, not read: no navigation bar to measure`);
  expect(found.ratio >= 3, `bars: ${theme} page, navigation keys rgb(${found.key}) on rgb(${found.background}) `
    + `contrast ${found.ratio.toFixed(2)}:1 (at least 3:1)`);
}

// adb cannot fill the clipboard on Android 9, 13 or 15, so the app's page copies: the text goes through the system's
// clipboard and comes back through the plugin.
const copy = text => js(`(() => { document.addEventListener("copy", event => {
  event.clipboardData.setData("text/plain", ${JSON.stringify(text)}); event.preventDefault(); }, { once: true });
  return document.execCommand("copy"); })()`, true);
const pasted = async () => (await invoke("android_clipboard_text")).text;

// The user's way (TKT-06): open the panel, long-press the amount, tap "Paste", read the amount.
async function checkPastePanel() {
  await restart();
  expect(await copy("12.34"), "paste-panel: the page copied");
  await openPanel();
  const at = await centre(find(`${PANEL} .ll-money-amount-button`));
  sh(`input swipe ${at.join(" ")} ${at.join(" ")} 900`);
  await tap(find(`${PANEL} .ll-money-paste`));
  await soon("the amount", async () => await amountShown() === "12.34");
  const got = await amountShown();
  expect(got === "12.34", `paste-panel: the amount shows what was copied (${got})`);
  shot("paste-panel");
}

// R33: one calculator key on the real panel reaches the native side as exactly one haptic. The page's bridge is
// wrapped (Tauri's core object is frozen, the object holding it is not) and a call counts once the plugin answered.
async function checkPanelHaptic() {
  await restart();
  await openPanel();
  const finger = await touchScreen("R33");
  if (!finger) return;
  const key = await centre(keyFor("5"));
  await js(`(() => { const core = window.__TAURI__.core; window.llHaptics = [];
    window.__TAURI__.core = { ...core, llWrapped: true, invoke: (command, args, options) => {
      const answer = core.invoke(command, args, options);
      if (command === "android_haptic") answer.then(() => window.llHaptics.push(args.kind), () => window.llHaptics.push("failed " + args.kind));
      return answer;
    } }; })()`);
  expect(await js("window.__TAURI__.core.llWrapped === true"), "R33: the page's native calls are being counted");
  sh(finger.tap(key));
  await soon("the haptic", () => js("window.llHaptics.length > 0"));
  await sleep(700); // a second one would follow
  const calls = await js("window.llHaptics");
  expect(await amountShown() === "5", `R33: the key was pressed (${await amountShown()})`);
  expect(calls.length === 1 && calls[0] === "KEYBOARD_TAP", `R33: one key, exactly one haptic (${JSON.stringify(calls)})`);
}

// Kills the app as soon as the page itself says it shows the amount "45": after a painted frame it logs a line, this
// script hears it on the debug socket and sends force-stop. The taps run beside, so that the line is heard at once.
async function killWhenShown(taps) {
  const socket = new WebSocket(await debuggerUrl());
  const mark = "ll-draft-shown";
  const watch = `new MutationObserver((_, observer) => {
    if (document.querySelector("${PANEL} .ll-money-number")?.textContent !== "45") return;
    observer.disconnect();
    requestAnimationFrame(() => setTimeout(() => console.log("${mark}")));
  }).observe(document.body, { subtree: true, childList: true, characterData: true })`;
  let installed, shown, timer;
  const watching = new Promise(resolve => { installed = resolve; });
  const seen = new Promise((resolve, reject) => {
    shown = resolve;
    timer = setTimeout(() => reject(new Error("the page never said it shows 45")), 20_000);
  });
  try {
    socket.onmessage = event => {
      const data = JSON.parse(event.data);
      if (data.id === 2) installed();
      if (data.method === "Runtime.consoleAPICalled" && data.params.args[0]?.value === mark) shown(Date.now());
    };
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error("debug socket failed")); });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.enable" }));
    socket.send(JSON.stringify({ id: 2, method: "Runtime.evaluate", params: { expression: watch } }));
    await watching;
    const tapping = new Promise(resolve => execFile(ADB, ["shell", taps], () => resolve()));
    const heard = await seen;
    sh(`am force-stop ${APP}`);
    console.log(`     the app was stopped within ${Date.now() - heard} ms of the page saying it shows 45`);
    await tapping;
  } finally {
    clearTimeout(timer);
    socket.close();
  }
}

// J9-S3: typed, not submitted, then killed. Each kill time on its own, reported as it comes. On the emulator about
// 110 ms pass from the finger going down to the draft on disk (65 until the page handles the key, 20 to write, 20 to
// disk). "at once" kills about 20 ms after the tap, before the digits are on screen: it is printed, not judged.
// "once shown" asks the narrower question, whether what could be seen survives. The frame can be a few tens of ms
// ahead of the disk and the stop takes that long to arrive, so it does not show that an instant kill would be safe.
// One press, one character, however fast (ui/kit/Key.jsx): touches written into the touch screen driver, and a hardware
// keyboard through adb. Every time exactly the digits pressed; an amount that cannot be read fails. About a minute.
async function checkTapsOnce() {
  const started = Date.now();
  await restart();
  await openPanel();
  const finger = await touchScreen("taps, touch");
  if (finger) await checkTouches(finger);

  // A hardware keyboard: digits typed at the panel, and Enter on a key reached with Tab.
  const typed = async (what, want, press) => {
    await press();
    await sleep(600);
    const shown = await amountShown();
    expect(shown === want, `taps, ${what}: ${want} expected (${shown ?? "the amount was not read"})`);
    await clearAmount();
  };
  await clearAmount();
  await typed("keyboard digits", "45", () => sh("input keyevent KEYCODE_4 KEYCODE_5"));
  await typed("keyboard Tab and Enter", "4", async () => {
    for (let i = 0; i < 40 && await js("document.activeElement?.dataset.moneyKey") !== "4"; i += 1) sh("input keyevent KEYCODE_TAB");
    sh("input keyevent KEYCODE_ENTER");
  });
  note(`taps: ${Math.round((Date.now() - started) / 1000)} s`);
}

// Each round prints what the page got: every pointerdown, pointerup and click on a key, and the amount. A click the
// browser does not send is only seen as missing there: the keys type at the press and need none.
async function checkTouches(finger) {
  const [four, five] = [await centre(keyFor("4")), await centre(keyFor("5"))];
  await js(`(() => { window.llTouch = []; const lifted = {};
    for (const type of ["pointerdown", "pointerup", "click"]) addEventListener(type, event => {
      const key = event.target.closest?.("[data-money-key]")?.dataset.moneyKey;
      if (!key) return;
      if (type === "pointerup") lifted[key] = performance.now();
      window.llTouch.push({ type, key, at: Math.round(event.timeStamp), pointerType: event.pointerType ?? "", buttons: event.buttons,
        detail: event.detail, trusted: event.isTrusted, late: type === "click" ? Math.round(performance.now() - lifted[key]) : undefined });
    }, true); })()`);

  const press = (at, slot = 0) => `${finger.down(slot, at)}; sleep 0.04; ${finger.up(slot)}`;
  const cases = [
    ["one tap", 8, () => ["4", press(four)]],
    ["4 then 5", 8, () => ["45", `${press(four)}; sleep 0.05; ${press(five)}`]],
    ["4 twice, quickly", 8, () => ["44", `${press(four)}; sleep 0.05; ${press(four)}`]],
    // Both down, then the two lifts close together, each finger first in turn.
    ["two fingers", 8, i => ["45", [finger.down(0, four), "sleep 0.04", finger.down(1, five), "sleep 0.03",
      finger.up(i % 2, false), "sleep 0.02", finger.up(1 - (i % 2))].join("; ")]],
  ];
  await clearAmount();
  for (const [name, rounds, make] of cases) {
    // "Quickly" is measured, not assumed: a round whose second press came late is run again, three times at most.
    for (let i = 0, attempt = 0; i < rounds; i += 1) {
      const [want, command] = make(i);
      await js("void (window.llTouch.length = 0)");
      sh(command);
      await sleep(700);
      const events = await js("window.llTouch.slice()");
      const shown = await amountShown();
      const what = `taps, ${name} (${i + 1})`;
      console.log(`     ${what}: amount ${shown}; ${events.map(e =>
        `${e.type} ${e.key} @${e.at} ${e.pointerType || "-"} buttons ${e.buttons} detail ${e.detail} ${e.trusted ? "trusted" : "made"}${
          e.type === "click" ? ` ${e.late} ms after the lift` : ""}`).join(", ")}`);
      const downs = events.filter(e => e.type === "pointerdown" && e.pointerType === "touch" && e.trusted);
      expect(downs.map(e => e.key).join("") === want && shown === want,
        `${what}: one character for each press, ${want} expected (${shown ?? "the amount was not read"}, ${downs.length} presses seen)`);
      if (name === "two fingers") {
        const ups = events.filter(e => e.type === "pointerup");
        const apart = ups.length === 2 ? ups[1].at - ups[0].at : NaN;
        expect(downs.length === 2 && downs[1].at < ups[0]?.at && apart < 80, `${what}: the fingers overlapped and lifted ${apart} ms apart (under 80)`);
      }
      await clearAmount();
      if (name !== "4 twice, quickly") continue;
      const gap = downs[1]?.at - events.find(e => e.type === "pointerup")?.at;
      if (gap <= 200) {
        attempt = 0;
      } else if (attempt < 3) {
        console.log(`     ${what}: ${gap} ms from the lift to the next press, again`);
        attempt += 1;
        i -= 1;
      } else {
        expect(false, `${what}: a quick second press was NOT tested (${gap} ms after the lift, over 200 in four tries)`);
        attempt = 0;
      }
    }
  }
}

async function checkDraftKill() {
  // null when the ledger cannot be read: that must not pass for "no record".
  const records = () => js("LifeLedgerData.read().ledger?.transactions?.length ?? null");
  for (const [when, pause] of [["at once", ""], ["after 150ms", "sleep 0.15; "], ["after 300ms", "sleep 0.3; "], ["after 2s", "sleep 2; "], ["once shown", null]]) {
    await restart();
    await openPanel();
    const finger = await touchScreen("draft");
    if (!finger) return;
    await soon("a ledger that reads", async () => Number.isInteger(await records()));
    const before = await records();
    const typed = `draft${when.replace(/\W/g, "")}`;
    await tap(PANEL_NOTE);
    await until("the keyboard", keyboardShown, 15_000);
    await steady(bounds);
    sh(`input text ${typed}`);
    await soon("the note", () => js(`(${PANEL_NOTE}).value === ${JSON.stringify(typed)}`));
    expect(await js(`(${PANEL_NOTE}).value === ${JSON.stringify(typed)}`), `draft ${when}: the note was typed`);
    await hideKeyboard();
    const [four, five] = [await centre(keyFor("4")), await centre(keyFor("5"))];
    const taps = `${finger.tap(four)}; ${finger.tap(five)}`;
    // One shell command, so nothing of this script's comes between the last key and the kill.
    if (pause === null) await killWhenShown(taps);
    else sh(`${taps}; ${pause}am force-stop ${APP}`);
    sh(`am start -W -n ${APP}/.MainActivity`);
    await ready();
    const after = await records();
    expect(Number.isInteger(before) && Number.isInteger(after) && after === before, `draft ${when}: no record was added (${before} -> ${after})`);
    const stored = await drafts("readonly", "get");
    if (when === "at once") {
      note(`draft at once: not judged, the kill comes before the digits are shown and written (stored ${JSON.stringify(stored?.values ?? null)})`);
      continue;
    }
    const twice = digits => (/^4*45+$/.test(digits ?? "") && digits !== "45" ? ": A KEY CAME TWICE" : "");
    expect(stored?.values?.expression === "45" && stored.values.note === typed, `draft ${when}: the stored draft survived the kill (${JSON.stringify(stored?.values ?? null)})${twice(stored?.values?.expression)}`);
    await openPanel({ keepDraft: true });
    const amount = await amountShown(), kept = await js(`(${PANEL_NOTE})?.value ?? null`);
    expect(amount === "45", `draft ${when}: the amount survived the kill (${amount})${twice(amount)}`);
    expect(kept === typed, `draft ${when}: the note survived the kill (${JSON.stringify(kept)})`);
    shot(`draft-${when.replace(/\W/g, "")}`);
  }
}

// How long "+" takes, printed and not judged: compare builds on one device. From the finger going down on "+" (the
// page's own pointerdown) to the panel being seen, and to a keypad key being able to take a press. Ten first openings
// after a cold start and ten later ones. Uses only what build b5172b5 also has.
async function checkOpenSpeed() {
  const armed = () => js(`(() => {
    window.llOpen = null;
    document.addEventListener("pointerdown", () => {
      const start = performance.now(), seen = {};
      const look = () => {
        const panel = document.querySelector("${PANEL}"), key = panel?.querySelector('[data-money-key="5"]');
        const visible = node => node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        if (visible(panel)) seen.visible ??= performance.now() - start;
        if (visible(key) && !key.disabled && !key.closest("[inert]")) seen.accepts ??= performance.now() - start;
        if (seen.visible !== undefined && seen.accepts !== undefined) window.llOpen = seen;
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, { capture: true, once: true });
  })()`);
  const openOnce = async () => {
    await armed();
    await tap(find(".ll-android-nav [data-kit=add]"));
    await until("the open panel", () => js("!!window.llOpen"), 20_000);
    const times = await js("window.llOpen");
    await js(`document.querySelector("${PANEL} .kit-handle").click()`);
    await until("the panel to leave", () => js(`!document.querySelector("${PANEL}")`), 10_000);
    await sleep(500);
    return times;
  };
  const runs = { cold: [], later: [] };
  for (let i = 0; i < 10; i += 1) {
    await restart();
    runs.cold.push(await openOnce());
    runs.later.push(await openOnce());
  }
  const median = values => { const sorted = [...values].sort((a, b) => a - b); return (sorted[4] + sorted[5]) / 2; };
  for (const [kind, times] of Object.entries(runs)) {
    for (const what of ["visible", "accepts"]) {
      const values = times.map(time => Math.round(time[what]));
      note(`open ${kind} ${what}: median ${median(values)} ms, each ${values.join(" ")}`);
    }
  }
}

// What the system itself says is taken by its bars, as edges of the page.
async function barEdges() {
  const { status, navigation } = await systemBars();
  const edges = { top: status.height, bottom: 0, left: 0, right: 0 };
  if (navigation.width > navigation.height) edges.bottom = navigation.height;
  else edges[navigation.left > 0 ? "right" : "left"] = navigation.width;
  return edges;
}

// AC-20: every category of the open list can be scrolled to and tapped. Only the list's own scroll box is moved,
// never the page, so a row no finger could reach stays unreachable.
async function checkCategoryList(label) {
  await click(`${PANEL} .ll-money-category`);
  const rows = `document.querySelectorAll("${PICKER} [data-kit=row]")`;
  await until("the category list", () => js(`${rows}.length > 0`), 10_000);
  await steady(() => js(`${rows}[0].getBoundingClientRect().top`));
  const box = row => `(() => { let node = (${row}).parentElement;
    while (node && !(node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY))) node = node.parentElement;
    return node; })()`;
  const reveal = row => js(`(() => { const row = ${row}, list = ${box(row)}; if (list)
    list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - row.offsetHeight) / 2; })()`);
  const edges = await barEdges();
  const count = await js(`${rows}.length`);
  const unreachable = [];
  for (let i = 0; i < count; i++) {
    await reveal(`${rows}[${i}]`);
    if (!(await inView(`${rows}[${i}]`, edges)).ok) unreachable.push(await js(`${rows}[${i}].textContent`));
  }
  expect(count > 0 && !unreachable.length, `${label}: all ${count} categories can be reached (not: ${unreachable.join(", ") || "none"})`);
  // A finger has to be able to scroll it too.
  const list = box(`${rows}[0]`);
  if (await js(`!!${list}`)) {
    await js(`${list}.scrollTop = 0`);
    const [x, from, to] = await js(`(() => { const r = ${list}.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height * 0.8, r.top + r.height * 0.3].map(value => Math.round(value * devicePixelRatio)); })()`);
    sh(`input swipe ${x} ${from} ${x} ${to} 300`);
    await soon("the list to scroll", () => js(`${list}.scrollTop > 0`));
    expect(await js(`${list}.scrollTop > 0`), `${label}: a swipe scrolls the list`);
  }
  const last = `${rows}[${count - 1}]`;
  await reveal(last);
  const name = await js(`${last}.querySelector(".kit-row-title").textContent`);
  shot(`${label}-categories`);
  await tap(last);
  await soon("the list to close", () => js(`!document.querySelector("${PICKER}")`));
  const chosen = await js(`document.querySelector("${PANEL} .ll-money-category").textContent`);
  expect(chosen.includes(name), `${label}: tapping the last one picks it (${name}: ${chosen})`);
}

// AC-14 on the panel: its main key clear of the system bars; with the keyboard up the note and the key both in sight
// (upright); on its side every category reachable (AC-20).
async function checkPanel(label, upright) {
  await click(MONEY_TAB);
  await openPanel();
  const key = await inView(MAIN_KEY, await barEdges());
  expect(key.ok, `${label}: the panel's main key is clear of the system bars (${key.left}..${key.right} x ${key.top}..${key.bottom} of ${key.width}x${key.height})`);
  shot(`${label}-panel`);
  if (upright) await checkKeyboard(`${label}-panel`, PANEL_NOTE, MAIN_KEY);
  else await checkCategoryList(label);
  for (const left of [1, 0]) await pressBack(left);
}

// Later tickets add their rules here.
const suites = {

  async R7() {
    await backOneByOne();
    await backInARow("three-at-once", "input keyevent 4 4 4");
    await backInARow("50ms-apart", `${BACK}; sleep 0.05; ${BACK}; sleep 0.05; ${BACK}`);
    await backWithKeyboard();
    await backAfterReload();
  },

  async R8() {
    await restart();
    const types = ["CONTEXT_CLICK", "CONFIRM", "CLOCK_TICK", "TEXT_HANDLE_MOVE", "KEYBOARD_TAP", "REJECT",
      "GESTURE_THRESHOLD_ACTIVATE"];
    await checkHapticRecords(types);
    for (const kind of types) {
      const error = await invoke("android_haptic", { kind }).then(() => null, failure => failure.message);
      expect(!error, `R8: haptic ${kind} returns${error ? ` (${error})` : ""}`);
    }
    for (const [ringer, dnd, mode] of [["NORMAL", "off", "normal"], ["VIBRATE", "off", "vibrate"],
      ["SILENT", "off", "silent"], ["NORMAL", "priority", "dnd"]]) {
      if (ringer === "VIBRATE" && !hasVibrator()) {
        note("R8: no vibrator on this device, so it has no vibrate mode: NOT checked");
        continue;
      }
      await setDnd("off");
      await setRinger(ringer);
      await setDnd(dnd);
      await soon(mode, async () => (await invoke("android_ringer_mode")).mode === mode);
      const answer = await invoke("android_ringer_mode");
      expect(answer.mode === mode, `R8: ringer mode is ${mode} (got ${answer.mode})`);
    }
  },

  async R15() {
    const overlays = sh("cmd overlay list");
    for (const navbar of ["gestural", "threebutton"]) {
      const missing = missingNavbar(overlays, NAVBAR + navbar, SDK);
      if (!missing) sh(`cmd overlay enable-exclusive --category ${NAVBAR}${navbar}`);
      else if (missing === "fail") {
        expect(false, `R15: not read: no ${navbar} navigation overlay in cmd overlay list`);
        continue;
      } else if (navbar === "gestural") {
        note("R15: gesture navigation is not on this version");
        continue;
      } else note("R15: no three-button overlay on this version: measured in the navigation it has");
      await rotate(0);
      await restart();
      await checkInsets(`R15-${navbar}-portrait`);
      await checkKeyboard(`R15-${navbar}`);
      await checkPanel(`R15-${navbar}-portrait`, true);
      await rotate(1); // no restart: the change has to be pushed
      await checkInsets(`R15-${navbar}-landscape`);
      await checkPanel(`R15-${navbar}-landscape`, false);
      await rotate(0);
    }
  },

  R33: checkPanelHaptic,
  open: checkOpenSpeed,
  "paste-panel": checkPastePanel,
  draft: checkDraftKill,
  taps: checkTapsOnce,

  async paste() {
    await restart();
    note("paste: a text copied by another app is NOT checked (adb cannot fill the clipboard): the app copies it itself");
    for (const [what, text, want] of [["a text", "12.34", "12.34"], ["a long text, cut to 64", "9".repeat(100), "9".repeat(64)]]) {
      expect(await copy(text), `paste: the page copied ${what}`);
      const got = await pasted();
      expect(got === want, `paste: ${what} comes back (${JSON.stringify(got)})`);
    }
    await copy("");
    const empty = await pasted();
    if (empty === "") expect(true, "paste: an empty clipboard is an empty string");
    else note(`paste: the clipboard could not be emptied (${JSON.stringify(empty.slice(0, 16))}), so the empty case is NOT checked`);
  },

  // The page's theme is set from script, both ways, whatever the system's is. The window dump names the light
  // appearance flags it has (apr=LIGHT_STATUS_BARS ...).
  async bars() {
    await restart();
    const was = await js("document.documentElement.dataset.theme");
    for (const [theme, light] of [["dark", false], ["light", true], ["dark", false]]) {
      await js(`document.documentElement.dataset.theme = "${theme}"`);
      await sleep(1000);
      const found = windowAppearance(sh("dumpsys window windows"), APP, SDK);
      if (!found) {
        expect(false, `bars: not read, no attributes of the app window in dumpsys window`);
        break;
      }
      for (const flag of ["LIGHT_STATUS_BARS", "LIGHT_NAVIGATION_BARS"]) {
        expect(found.includes(flag) === light, `bars: ${theme} page, ${flag} is ${light ? "set" : "not set"}`);
      }
      shot(`bars-${theme}`);
      if (SDK < 30) checkKeyContrast(theme);
    }
    await js(`document.documentElement.dataset.theme = ${JSON.stringify(was)}`);
  },

  // A rule of its own: each configuration change restores the settings itself.
  recreate: checkChanges,
};

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : Object.keys(suites);
const alone = Object.fromEntries(Object.keys(CHANGES).map(name => [name, () => checkChanges([name])]));
const runnable = { ...suites, ...alone, replaced: checkReplaced };
const unknown = names.filter(name => !runnable[name]);
if (unknown.length) {
  console.error(`unknown rule: ${unknown.join(", ")}`);
  process.exit(2);
}

const saved = saveSettings();
console.log(`saved settings, restored at the end: ${JSON.stringify(saved)}`);
let restoring;
async function finish(code) {
  restoring ||= restoreSettings(saved).then(() => {
    try {
      if (touchDir) rmSync(touchDir, { recursive: true, force: true });
      if (screen) sh(`rm -rf ${TOUCH_FILES}`);
      if (rooted) adb("unroot");
    } catch (error) { console.error(`could not leave the touch driver as it was: ${error.message}`); }
    dropForward();
  });
  await restoring;
  process.exit(code);
}
process.on("SIGINT", () => finish(130));
process.on("SIGTERM", () => finish(143));
setTimeout(() => { console.error("android-native-check timed out"); finish(3); }, TOTAL_TIMEOUT).unref();

for (const name of names) {
  try { await runnable[name](); } catch (error) { expect(false, `${name}: ${error.message}`); }
}
if (notes) console.log(`${notes} check(s) not on this version`);
if (failures.length) console.error(`${failures.length} check(s) failed`);
await finish(failures.length ? 1 : 0);
