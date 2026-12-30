// Checks the native shell on a booted emulator that already has the app installed (debug or test-signed build,
// its WebView open to debugging). It starts no emulator. The system settings it changes are put back at the end.
//   node scripts/android-native-check.mjs [R7 R8 R15 recreate]
// env: ADB or ANDROID_HOME, APP_ID (default: the test id), OUT (folder for screenshots).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANDROID_TEST_ID } from "./android-manifest.mjs";

const ADB = process.env.ADB || join(process.env.ANDROID_HOME || "", "platform-tools", "adb");
const APP = process.env.APP_ID || ANDROID_TEST_ID;
const OUT = process.env.OUT;
const TOTAL_TIMEOUT = 20 * 60_000;
const NAVBAR = "com.android.internal.systemui.navbar.";
const DND = { 0: "off", 1: "priority", 2: "none", 3: "alarms" };
const RINGER = { 0: "SILENT", 1: "VIBRATE", 2: "NORMAL" };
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
    fontScale: sh("settings get system font_scale"),
    density: sh("wm density").match(/Override density: (\d+)/)?.[1] ?? "reset",
    haptics: sh("settings get system haptic_feedback_enabled"),
    fontWeight: sh("settings get secure font_weight_adjustment"),
    theme: sh(`settings get secure ${THEME}`),
  };
}

const put = (table, name, value) =>
  (value === "null" ? `settings delete ${table} ${name}` : `settings put ${table} ${name} '${value}'`);

function restoreSettings(saved) {
  const system = (name, value) => put("system", name, value);
  const commands = [
    saved.navbar && `cmd overlay enable-exclusive --category ${saved.navbar}`,
    "cmd notification set_dnd off",
    RINGER[saved.ringer] && `cmd audio set-ringer-mode ${RINGER[saved.ringer]}`,
    DND[saved.zen] && `cmd notification set_dnd ${DND[saved.zen]}`,
    system("user_rotation", saved.rotation),
    system("accelerometer_rotation", saved.autoRotate),
    system("font_scale", saved.fontScale),
    `wm density ${saved.density}`,
    system("haptic_feedback_enabled", saved.haptics),
    put("secure", "font_weight_adjustment", saved.fontWeight),
    put("secure", THEME, saved.theme),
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

// Back (R7). Layers: the category picker, the Money sheet, and "not on Today".
const BACK = "input keyevent 4";
const layersOpen = () => js(`[!!document.querySelector("#moneyPickerPanel:not([hidden])"),
  !!document.querySelector("#moneySheetRoot.money-open"), document.body.dataset.activeView !== "today"].filter(Boolean).length`);
const inFront = () => (sh("dumpsys activity activities").match(/ResumedActivity[=:][^\n]*? ([\w.]+)\//)?.[1] ?? "") === APP;
const pid = () => sh(`pidof ${APP} || true`);
const click = async selector => {
  await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await sleep(800);
};

// The steps of #107: the old Money sheet, then its category chooser. Opened from script, so nothing is touched.
async function openMoneyLayers() {
  await click(".ll-android-nav .kit-tab:nth-child(2)");
  await click("#ledgerView [data-money-add]");
  await click("#moneySheetRoot [data-picker-btn]");
  if (keyboardShown()) { sh(BACK); await sleep(1500); } // the keyboard goes first, checked on its own below
  expect(await layersOpen() === 3, `R7: three layers are open (${await layersOpen()})`);
}

async function leaves(label) {
  await sleep(1500); // the listener is removed
  sh(BACK);
  await sleep(2000);
  expect(!inFront(), `R7: ${label}: Back on Today leaves the app`);
}

async function backOneByOne() {
  await restart();
  await openMoneyLayers();
  const process = pid();
  for (const left of [2, 1, 0]) {
    sh(BACK);
    await sleep(1500);
    expect(inFront() && pid() === process, `R7: #107: the app stays in front, pid ${process} -> ${pid()}`);
    expect(await layersOpen() === left, `R7: #107: one press closes one layer (${await layersOpen()} left, want ${left})`);
  }
  await leaves("#107");
}

async function backInARow(label, command) {
  await restart();
  await openMoneyLayers();
  const process = pid();
  sh(command);
  await sleep(3000);
  expect(inFront() && pid() === process, `R7: ${label}: the app stays in front, pid ${process} -> ${pid()}`);
  expect(await layersOpen() === 0, `R7: ${label}: all three layers closed (${await layersOpen()} left)`);
  shot(`R7-${label}`);
  await leaves(label);
}

async function backWithKeyboard() {
  await restart();
  await click(".ll-android-nav .kit-tab:nth-child(2)");
  await click("#ledgerView [data-money-add]");
  if (!keyboardShown()) {
    const at = await js(`(() => { const r = document.querySelector('#moneySheetRoot input[name="amount"]').getBoundingClientRect();
      return { x: (r.left + r.width / 2) * devicePixelRatio, y: (r.top + r.height / 2) * devicePixelRatio }; })()`);
    sh(`input tap ${Math.round(at.x)} ${Math.round(at.y)}`);
  }
  await until("the keyboard", keyboardShown, 15_000);
  await sleep(1500);
  const before = await layersOpen();
  sh(BACK);
  await sleep(1500);
  expect(!keyboardShown() && await layersOpen() === before, "R7: the first press only hides the keyboard");
}

async function backAfterReload() {
  const reload = async () => {
    await restart();
    await openMoneyLayers();
    await js("window.llBeforeReload = true; location.reload()");
    await until("the reload", () => js(`!window.llBeforeReload && !!document.querySelector("#homeDayNote") && !!window.__TAURI__`), 60_000);
    await sleep(2000);
  };
  await reload();
  await leaves("reload with layers open");
  await reload();
  await openMoneyLayers();
  for (let i = 0; i < 3; i++) { sh(BACK); await sleep(1500); }
  expect(inFront() && await layersOpen() === 0, "R7: after a reload each press still closes a layer");
  await leaves("after closing them again");
}

// The system's own list of vibrations is the only trace a haptic leaves; a device without a vibrator has none.
async function checkHapticRecords(types) {
  if (!sh("cmd vibrator_manager list || true")) {
    console.log("note R8: no vibrator here, so whether anything is felt is NOT checked (names: tests/android-native.test.mjs)");
    return;
  }
  sh("settings put system haptic_feedback_enabled 1");
  const records = () => sh("dumpsys vibrator_manager").split(APP).length - 1;
  const before = records();
  for (const kind of types) await invoke("android_haptic", { kind });
  await sleep(1500);
  const after = records();
  expect(after > before, `R8: the system recorded the app's haptics (${before} -> ${after} mentions)`);
}

// Settings changed while the app is in the background, with the Money sheet open and an amount typed. The sheet and
// the amount must still be there, Back must still close one layer per press, and the page must look as it would
// after a cold start with the same settings.
const amount = `document.querySelector('#moneySheetRoot.money-open input[name="amount"]')`;
const accent = () => sh("cmd overlay lookup android android:color/system_accent1_500");
const CHANGES = {
  density: () => `wm density ${Math.round(Number(sh("wm density").match(/(\d+)\s*$/)[1]) * 1.15)}`,
  fontScale: () => "settings put system font_scale 1.3",
  fontWeight: () => "settings put secure font_weight_adjustment 300",
  // New system colours, as a new wallpaper brings them. Before Android 16 the system recreates the Activity for
  // this whatever the manifest says: the sheet check is then red, and what follows checks the reconnection.
  colours: () => `settings put secure ${THEME} '${JSON.stringify({
    "android.theme.customization.color_source": "preset",
    "android.theme.customization.system_palette": "B3261E",
    "android.theme.customization.accent_color": "B3261E",
    "android.theme.customization.theme_style": "VIBRANT",
  })}'`,
};

async function openMoneySheet() {
  await click(".ll-android-nav .kit-tab:nth-child(2)");
  await click("#ledgerView [data-money-add]");
  await js(`${amount}.value = "12.34"; window.llSamePage = true`);
  if (keyboardShown()) { sh(BACK); await sleep(1500); }
}

// A fixed line of text as the page draws it now.
const look = () => js(`(() => { const line = document.body.appendChild(document.createElement("span"));
  line.style.cssText = "position:absolute;white-space:nowrap;font:400 16px/1.5 sans-serif";
  line.textContent = "Hamburgefonstiv 0123456789";
  const { width, height } = line.getBoundingClientRect(); line.remove();
  return { width, height, ratio: devicePixelRatio }; })()`);
const sameLook = (a, b) => Object.keys(a).every(key => Math.abs(a[key] - b[key]) <= a[key] * 0.01);

// Does something while the app is in the background and brings it back.
async function away(change) {
  sh("input keyevent 3"); // Home
  await sleep(1500);
  change();
  await sleep(5000);
  sh(`am start -W -n ${APP}/.MainActivity`);
  await sleep(3000);
  await until("the page", () => js(`!!document.querySelector("#homeDayNote") && !!window.__TAURI__`), 60_000);
}

async function checkChange(name, saved) {
  await restart();
  const before = await look();
  await openMoneySheet();
  const process = pid();
  const colour = name === "colours" && accent();
  await away(() => sh(CHANGES[name]()));
  const changed = await look();
  if (name === "colours") expect(accent() !== colour, `${name}: the system colours did change (otherwise nothing is tested)`);
  expect(pid() === process, `${name}: the same process`);
  const kept = await js(`window.llSamePage === true && ${amount}?.value === "12.34"`);
  expect(kept, `${name}: the sheet and the typed amount are still there`);
  if (!kept) { await sleep(2000); await openMoneySheet(); } // Back has to work on the new page too
  for (const left of [1, 0]) {
    sh(BACK);
    await sleep(1500);
    expect(inFront() && pid() === process && await layersOpen() === left,
      `${name}: one press closes one layer (${await layersOpen()} left, want ${left})`);
  }
  await checkKeyboard(name);
  await checkInsets(name);

  if (name === "fontScale") {
    expect(Math.abs(changed.width / before.width - 1.3) <= 0.05,
      `${name}: the text grew with the font size (${before.width} -> ${changed.width})`);
  }
  await restart(); // cold, with the setting still changed
  const cold = await look();
  expect(sameLook(cold, changed), `${name}: as after a cold start (${JSON.stringify(changed)} vs ${JSON.stringify(cold)})`);
  await away(() => restoreSettings(saved));
  const restored = await look();
  expect(sameLook(before, restored),
    `${name}: back to how it was once restored (${JSON.stringify(before)} vs ${JSON.stringify(restored)})`);
}

async function checkChanges() {
  const saved = saveSettings();
  for (const name of Object.keys(CHANGES)) {
    try {
      await checkChange(name, saved);
    } catch (error) {
      expect(false, `${name}: ${error.message}`);
    } finally {
      restoreSettings(saved);
      await sleep(3000);
    }
  }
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

  // A rule of its own: each configuration change restores the settings itself.
  recreate: checkChanges,
};

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : Object.keys(suites);
const unknown = names.filter(name => !suites[name]);
if (unknown.length) {
  console.error(`unknown rule: ${unknown.join(", ")}`);
  process.exit(2);
}

const saved = saveSettings();
console.log(`saved settings, restored at the end: ${JSON.stringify(saved)}`);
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
