// Checks the native shell on a booted emulator that already has the app installed (debug or test-signed build,
// its WebView open to debugging). It starts no emulator. The system settings it changes are put back at the end.
//   node scripts/android-native-check.mjs [R8 R15]
// env: ADB or ANDROID_HOME, APP_ID (default: the test id), OUT (folder for screenshots).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANDROID_TEST_ID } from "./android-manifest.mjs";

const ADB = process.env.ADB || join(process.env.ANDROID_HOME || "", "platform-tools", "adb");
const APP = process.env.APP_ID || ANDROID_TEST_ID;
const OUT = process.env.OUT;
const TOTAL_TIMEOUT = 10 * 60_000;
const NAVBAR = "com.android.internal.systemui.navbar.";
const DND = { 0: "off", 1: "priority", 2: "none", 3: "alarms" };
const RINGER = { 0: "SILENT", 1: "VIBRATE", 2: "NORMAL" };

const adb = (...args) => execFileSync(ADB, args, { maxBuffer: 64e6, timeout: 60_000 });
const sh = command => adb("shell", command).toString().trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const failures = [];
const expect = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
};
const near = (a, b) => Math.abs(a - b) <= 2;

let port;
async function js(expression) {
  const pid = sh(`pidof ${APP}`).split(" ")[0];
  if (port) adb("forward", "--remove", `tcp:${port}`);
  port = adb("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`).toString().trim();
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(5000) })).json();
  const socket = new WebSocket(pages.find(page => page.type === "page").webSocketDebuggerUrl);
  let timer;
  try {
    const answer = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`page did not answer: ${expression}`)), 10_000);
      socket.onerror = () => reject(new Error("debug socket failed"));
      socket.onclose = () => reject(new Error("page closed"));
      socket.onopen = () => socket.send(JSON.stringify({
        id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true },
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

async function until(what, check, ms = 30_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      if (await check()) return true;
    } catch (error) { last = error; }
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

async function restart() {
  sh(`am force-stop ${APP}`);
  sh(`am start -W -n ${APP}/.MainActivity`);
  await until("the page", () => js(`document.readyState === "complete" && !!window.__TAURI__ && !!document.querySelector("#homeDayNote")`), 60_000);
  await sleep(2000);
  await js(`document.querySelector("[data-tc-onboard-dismiss]")?.click()`);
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
  };
}

function restoreSettings(saved) {
  const system = (name, value) => (value === "null" ? `settings delete system ${name}` : `settings put system ${name} ${value}`);
  const commands = [
    saved.navbar && `cmd overlay enable-exclusive --category ${saved.navbar}`,
    "cmd notification set_dnd off",
    RINGER[saved.ringer] && `cmd audio set-ringer-mode ${RINGER[saved.ringer]}`,
    DND[saved.zen] && `cmd notification set_dnd ${DND[saved.zen]}`,
    system("user_rotation", saved.rotation),
    system("accelerometer_rotation", saved.autoRotate),
  ];
  for (const command of commands.filter(Boolean)) {
    try { sh(command); } catch (error) { console.error(`could not restore: ${command}: ${error.message}`); }
  }
}

const rotate = async value => {
  sh("settings put system accelerometer_rotation 0");
  sh(`settings put system user_rotation ${value}`);
  await sleep(3000);
};

// What the system itself says the bars measure, in CSS pixels.
async function systemBars() {
  const dump = sh("dumpsys window");
  const ratio = await js("devicePixelRatio");
  const size = type => {
    const match = dump.match(new RegExp(`type=${type} frame=\\[(-?\\d+),(-?\\d+)\\]\\[(-?\\d+),(-?\\d+)\\][^\\n]*?visible=true`));
    if (!match) throw new Error(`no visible ${type} in dumpsys window`);
    const [left, top, right, bottom] = match.slice(1).map(Number);
    return { left, width: (right - left) / ratio, height: (bottom - top) / ratio };
  };
  return { status: size("statusBars"), navigation: size("navigationBars") };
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

const note = `document.querySelector("#homeDayNote")`;
const keyboardShown = () => /mInputShown=true/.test(sh("dumpsys input_method"));

async function checkKeyboard(label) {
  // Put the field low on the screen, where the keyboard will be, but clear of a bar at the bottom edge.
  await js(`scrollBy({ top: ${note}.getBoundingClientRect().top - innerHeight * 0.65, behavior: "instant" })`);
  await sleep(800);
  const before = await js(`(() => { const r = ${note}.getBoundingClientRect();
    return { height: innerHeight, ratio: devicePixelRatio, x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  sh(`input tap ${Math.round(before.x * before.ratio)} ${Math.round(before.y * before.ratio)}`);
  await until("the keyboard", keyboardShown, 15_000);
  await sleep(1500);
  const { keyboard } = await invoke("android_insets");
  const after = await js(`(() => { const field = ${note}, r = field.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { height: innerHeight, top: r.top, bottom: r.bottom, focused: document.activeElement === field, hit: hit === field }; })()`);
  expect(after.focused && keyboard > 0, `${label}: the field has focus and the keyboard is ${keyboard} high`);
  expect(near(after.height, before.height - keyboard),
    `${label}: the page shrank once by the keyboard (${before.height} -> ${after.height})`);
  expect(after.top >= 0 && after.bottom <= after.height && after.hit,
    `${label}: the field is visible and uncovered (${after.top}..${after.bottom} of ${after.height})`);
  shot(`${label}-keyboard`);
  sh("input keyevent 4"); // hides the keyboard only
  await until("the keyboard to hide", () => !keyboardShown(), 15_000);
  await sleep(1000);
  expect(near(await js("innerHeight"), before.height), `${label}: the page is full height again`);
}

// Later tickets add their rules here.
const suites = {
  async R8() {
    await restart();
    for (const kind of ["CONTEXT_CLICK", "CONFIRM", "CLOCK_TICK", "TEXT_HANDLE_MOVE", "KEYBOARD_TAP", "REJECT",
      "GESTURE_THRESHOLD_ACTIVATE"]) {
      const error = await invoke("android_haptic", { kind }).then(() => null, failure => failure.message);
      expect(!error, `R8: haptic ${kind} returns${error ? ` (${error})` : ""}`);
    }
    for (const [ringer, dnd, mode] of [["NORMAL", "off", "normal"], ["VIBRATE", "off", "vibrate"],
      ["SILENT", "off", "silent"], ["NORMAL", "priority", "dnd"]]) {
      sh("cmd notification set_dnd off");
      sh(`cmd audio set-ringer-mode ${ringer}`);
      sh(`cmd notification set_dnd ${dnd}`);
      await sleep(1000);
      const answer = await invoke("android_ringer_mode");
      expect(answer.mode === mode, `R8: ringer mode is ${mode} (got ${answer.mode})`);
    }
  },

  // The main button of a panel is checked by the ticket that adds the panel (TKT-06).
  async R15() {
    for (const navbar of ["gestural", "threebutton"]) {
      sh(`cmd overlay enable-exclusive --category ${NAVBAR}${navbar}`);
      await rotate(0);
      await restart();
      await checkInsets(`R15-${navbar}-portrait`);
      await checkKeyboard(`R15-${navbar}`);
      await rotate(1); // no restart: the change has to be pushed
      await checkInsets(`R15-${navbar}-landscape`);
      await rotate(0);
    }
  },
};

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : Object.keys(suites);
const unknown = names.filter(name => !suites[name]);
if (unknown.length) {
  console.error(`unknown rule: ${unknown.join(", ")}`);
  process.exit(2);
}

const saved = saveSettings();
let restored = false;
function finish(code) {
  if (!restored) {
    restored = true;
    restoreSettings(saved);
    if (port) try { adb("forward", "--remove", `tcp:${port}`); } catch { /* the emulator is gone */ }
  }
  process.exit(code);
}
process.on("SIGINT", () => finish(130));
process.on("SIGTERM", () => finish(143));
setTimeout(() => { console.error("android-native-check timed out"); finish(3); }, TOTAL_TIMEOUT).unref();

for (const name of names) {
  try { await suites[name](); } catch (error) { expect(false, `${name}: ${error.message}`); }
}
if (failures.length) console.error(`${failures.length} check(s) failed`);
finish(failures.length ? 1 : 0);
