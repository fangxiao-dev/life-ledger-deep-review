// The Android kit in the shared preview: style parity with the app's global rules, motion and haptics (R18),
// the preview's isolation (R19), names, touch targets and focus (R20).
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { after, before } from "node:test";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";
import { startPreview } from "../scripts/android-preview.mjs";
import { buildUI } from "../scripts/build-ui.mjs";
import { MOTION } from "../ui/kit/motion.js";
import { styleDiff } from "./preview/styleDiff.mjs";
import { text } from "./preview/text.js";

const root = new URL("../", import.meta.url);
const skip = !hasPlaywright;
let server, url, browser;

before(async () => {
  if (skip) return;
  ({ server, url } = await startPreview({ port: 0 }));
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  // The "chromium" channel runs headless in the full build; the separate headless shell may not be installed.
  browser = await chromium.launch({ headless: true, channel: "chromium" });
});
after(async () => {
  await browser?.close();
  server?.close();
});

// Opens the preview; every element.animate() call and page error is recorded.
async function open({ lang = "zh", width = 412, screen = "components", init, ...options } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 915 }, ...options });
  const problems = [];
  const external = [];
  page.on("console", message => { if (["error", "warning"].includes(message.type())) problems.push(message.text()); });
  page.on("pageerror", error => problems.push(error.message));
  page.on("request", request => { if (!request.url().startsWith(url) && !request.url().startsWith("data:")) external.push(request.url()); });
  await page.addInitScript(() => {
    window.__animations = [];
    const original = Element.prototype.animate;
    Element.prototype.animate = function (frames, timing) {
      window.__animations.push({ target: String(this.getAttribute("class")), frames, ...timing });
      return original.call(this, frames, timing);
    };
  });
  if (init) await page.addInitScript(init);
  await page.goto(`${url}?lang=${lang}&screen=${screen}`);
  await page.locator("#root > *").first().waitFor();
  return { page, problems, external };
}

const settle = page => page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
const sheetOf = page => page.locator("[data-kit=sheet]");

async function openSheet(page, t = text.zh) {
  await page.getByRole("button", { name: t.openSheet }).click();
  await sheetOf(page).waitFor();
  await settle(page);
}

async function drag(page, share) {
  const handle = await page.locator(".kit-handle").boundingBox();
  const { height } = await sheetOf(page).boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + height * share, { steps: 8 });
  const moved = await sheetOf(page).evaluate(node => new DOMMatrix(getComputedStyle(node).transform).m42);
  await page.mouse.up();
  return { moved, height };
}

// One entry per motion a user can trigger here: what to do and which haptics it must send.
const TRIGGERS = [
  ["capture", page => page.locator(".preview-page > [data-kit=add]").click(), ["CONTEXT_CLICK"]],
  ["habit", page => page.getByRole("button", { name: "habit", exact: true }).click(), ["CONFIRM"]],
  ["tab", page => page.locator("[data-kit=tab]").nth(1).click(), ["CLOCK_TICK"]],
  ["same tab", page => page.locator("[data-kit=tab][aria-current=page]").click(), []],
  ["key", page => page.locator(".preview-page > .preview-keypad .kit-key-digit").first().click(), ["KEYBOARD_TAP"]],
  ["save key", page => page.locator(".preview-page > .preview-keypad .kit-key-confirm").click(), ["KEYBOARD_TAP", "CONFIRM"]],
  ["list", page => page.getByRole("button", { name: "list", exact: true }).click(), ["REJECT"]],
  ["push", page => page.getByRole("button", { name: "push", exact: true }).click(), []],
  ["splash", page => page.getByRole("button", { name: "splash", exact: true }).click(), ["CLOCK_TICK"]],
  ["sheet open", page => openSheet(page), []],
  ["sheet rebound", page => drag(page, 0.3), ["TEXT_HANDLE_MOVE"]],
  ["sheet drag close", async page => { await drag(page, 0.7); await sheetOf(page).waitFor({ state: "detached" }); }, ["TEXT_HANDLE_MOVE"]],
  ["sheet tap close", async page => { await openSheet(page); await page.locator(".kit-handle").click(); await sheetOf(page).waitFor({ state: "detached" }); }, []],
];

async function runTriggers(page, check) {
  for (const [name, act, haptics] of TRIGGERS) {
    await page.evaluate(() => { window.__animations = []; window.__haptics = []; });
    await act(page);
    await check(name, haptics, await page.evaluate(() => ({ haptics: window.__haptics, animations: window.__animations })));
    await settle(page);
  }
}

for (const [name, options] of [
  ["light, zh, 412", { lang: "zh", width: 412, theme: "light" }],
  ["dark, de, 360, touch", { lang: "de", width: 360, theme: "dark", hasTouch: true, isMobile: true }],
]) {
  test(`the kit computes the same styles under the app's stylesheets (${name})`, { skip }, async () => {
    const found = await styleDiff(browser, url, text[options.lang], options);
    const linked = [...(await readFile(new URL("public/index.html", root), "utf8")).matchAll(/rel="stylesheet"/g)].length;
    assert.equal(found.sheets[1] - found.sheets[0], linked, "every app stylesheet is loaded");
    assert.ok(found.compared > 500, `compared ${found.compared}`);
    assert.equal(found.extra, 0);
    assert.deepEqual(found.diffs, []);
  });
}

test("R18: the eight motions carry the specified durations, curves and haptics", () => {
  const spatial = "cubic-bezier(0.38, 1.21, 0.22, 1)";
  const fast = "cubic-bezier(0.42, 1.67, 0.21, 0.9)";
  const slow = "cubic-bezier(0.39, 1.29, 0.35, 0.98)";
  const effects = "cubic-bezier(0.34, 0.8, 0.34, 1)";
  const fastEffects = "cubic-bezier(0.31, 0.94, 0.34, 1)";
  const actual = Object.fromEntries(Object.entries(MOTION).map(([name, motion]) => [name, Object.fromEntries(Object.entries(motion)
    .map(([key, value]) => [key, Array.isArray(value) ? value.map(track => `${track.duration} ${track.easing}`) : value]))]));
  assert.deepEqual(actual, {
    capture: { haptic: "CONTEXT_CLICK", enter: [`500 ${spatial}`] },
    habit: { haptic: "CONFIRM", hold: 160, enter: [`350 ${fast}`] },
    tab: { haptic: "CLOCK_TICK", enter: [`350 ${fast}`, `150 ${fastEffects}`] },
    sheet: { haptic: "TEXT_HANDLE_MOVE", enter: [`500 ${spatial}`], exit: [`240 ${effects}`] },
    keypad: { haptic: "KEYBOARD_TAP", commitHaptic: "CONFIRM", enter: [`120 ${fastEffects}`], digit: [`260 ${fast}`] },
    list: { haptic: "REJECT", undoHaptic: "CLOCK_TICK", enter: [`420 ${spatial}`], exit: [`220 ${effects}`] },
    push: { haptic: null, enter: [`380 ${spatial}`] },
    splash: { haptic: "CLOCK_TICK", hold: 2500, enter: [`650 ${slow}`], text: [`650 ${slow}`], exit: [`320 ${effects}`] },
  });
});

test("R18: each motion sends its haptic exactly once, and animates", { skip }, async () => {
  const { page, problems } = await open();
  await page.evaluate(() => window.__preview.setHaptics(type => window.__haptics.push(type)));
  const moving = { habit: 350, tab: 350, key: 120, list: 220, push: 380, splash: 320, "sheet open": 500, "sheet rebound": 500, "sheet drag close": 240 };
  await runTriggers(page, (name, haptics, seen) => {
    assert.deepEqual(seen.haptics, haptics, name);
    if (moving[name]) assert.equal(seen.animations[0]?.duration, moving[name], `${name}: duration`);
  });
  assert.deepEqual(problems, []);
  await page.close();
});

for (const [name, options, prepare] of [
  ["the media query", { reducedMotion: "reduce" }],
  ["html.motion-reduced", {}, () => document.documentElement.classList.add("motion-reduced")],
]) {
  test(`R18: reduced motion by ${name} only fades for 150ms`, { skip }, async () => {
    const { page, problems } = await open(options);
    if (prepare) await page.evaluate(prepare);
    await page.evaluate(() => window.__preview.setHaptics(type => window.__haptics.push(type)));
    let animated = 0;
    await runTriggers(page, async (trigger, haptics, seen) => {
      assert.deepEqual(seen.haptics, haptics, trigger);
      for (const { frames, duration } of seen.animations) {
        assert.deepEqual([...new Set(frames.flatMap(Object.keys))].sort(), ["offset", "opacity"], trigger);
        assert.equal(duration, 150, trigger);
      }
      animated += seen.animations.length;
    });
    assert.ok(animated >= 10, `animated ${animated}`);
    await openSheet(page);
    const { moved } = await drag(page, 0.3);
    assert.equal(moved, 0, "the sheet does not travel with the finger");
    assert.deepEqual(problems, []);
    await page.close();
  });
}

test("R18: without a bridge, or with a failing one, actions still work", { skip }, async () => {
  for (const bridge of ["none", "throws", "rejects"]) {
    const { page, problems } = await open();
    await page.evaluate(kind => {
      window.__haptics = [];
      if (kind === "throws") window.__preview.setHaptics(() => { throw new Error("no"); });
      if (kind === "rejects") window.__preview.setHaptics(() => Promise.reject(new Error("no")));
    }, bridge);
    await runTriggers(page, () => {});
    assert.equal(await page.locator("[data-kit=tab][aria-current=page] .kit-tab-label").textContent(), text.zh.nav[1], bridge);
    assert.equal(await page.locator(".preview-page header p").textContent(), `${text.zh.presses} 1`, `${bridge}: the "+" press still ran`);
    assert.deepEqual(problems, [], bridge);
    await page.close();
  }
});

test("the sheet drags closed, springs back, keeps focus inside and returns it", { skip }, async () => {
  const { page, problems } = await open({ hasTouch: true });
  const trigger = page.getByRole("button", { name: text.zh.openSheet });
  const returned = () => trigger.evaluate(node => node === document.activeElement);
  const gone = () => sheetOf(page).waitFor({ state: "detached" });
  await openSheet(page);
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press(i < 20 ? "Tab" : "Shift+Tab");
    assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest("[role=dialog]"))), `tab ${i}`);
  }
  const { moved, height } = await drag(page, 0.5);
  assert.ok(Math.abs(moved - height / 2) < 2, `follows the finger: ${moved} of ${height}`);
  await settle(page);
  assert.equal(await sheetOf(page).evaluate(node => getComputedStyle(node).transform), "none", "springs back");
  // After a drag the handle still works from the keyboard.
  await page.locator(".kit-handle").focus();
  await page.keyboard.press("Enter");
  await gone();
  assert.ok(await returned(), "focus after keyboard close");

  await openSheet(page);
  await drag(page, 0.7);
  await gone();
  assert.ok(await returned(), "focus after drag close");

  // A real touch drag: the browser must not take the gesture over as a scroll.
  await openSheet(page);
  const box = await page.locator(".kit-handle").boundingBox();
  const session = await page.context().newCDPSession(page);
  const touch = (type, y) => session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: box.x + 24, y }] });
  await touch("touchStart", box.y + 24);
  for (let step = 1; step <= 10; step += 1) await touch("touchMove", box.y + 24 + step * 45);
  await touch("touchEnd");
  await gone();
  assert.ok(await returned(), "focus after touch drag");
  assert.deepEqual(problems, []);
  await page.close();
});

for (const lang of ["zh", "en", "de"]) {
  test(`R20: names, 48px targets and focus (${lang})`, { skip }, async () => {
    const t = text[lang];
    const { page, problems } = await open({ lang, width: 360 });
    const check = async where => {
      await settle(page);
      const found = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll("button")]
          .filter(node => node.getBoundingClientRect().width > 0 && !node.closest('[style*="width: 1px"]'));
        return {
          count: buttons.length,
          unnamed: buttons.filter(node => !(node.getAttribute("aria-label") ?? node.textContent).trim()).map(node => node.className),
          small: buttons.filter(node => node.getBoundingClientRect().width < 48 || node.getBoundingClientRect().height < 48).map(node => node.className),
        };
      });
      assert.ok(found.count > 1, where);
      assert.deepEqual([found.unnamed, found.small], [[], []], where);
    };
    await check("page");
    await openSheet(page, t);
    await check("sheet");
    assert.equal(await page.locator(".kit-handle").getAttribute("aria-label"), t.close);
    await page.keyboard.press("Escape");
    await sheetOf(page).waitFor({ state: "detached" });
    assert.ok(await page.getByRole("button", { name: t.openSheet }).evaluate(node => node === document.activeElement), "focus returns");

    const trigger = page.getByRole("button", { name: t.openConfirm });
    const dialog = page.getByRole("alertdialog");
    const presses = page.locator(".preview-page header p");
    for (const dismiss of [() => page.keyboard.press("Escape"), () => page.mouse.click(5, 5)]) {
      await trigger.click();
      await dialog.waitFor();
      await check("dialog");
      assert.ok(await page.locator("[data-kit=cancel]").evaluate(node => node === document.activeElement), "cancel is focused");
      await dismiss();
      await dialog.waitFor({ state: "detached" });
      assert.equal(await presses.textContent(), `${t.presses} 0`, "nothing confirmed");
      assert.ok(await trigger.evaluate(node => node === document.activeElement), "focus returns");
    }
    await trigger.click();
    await page.locator("[data-kit=ok]").click();
    assert.equal(await presses.textContent(), `${t.presses} 1`, "the counter sees a confirmation");
    assert.deepEqual(problems, []);
    await page.close();
  });
}

// Records every storage access and every call into a fake native bridge.
function recorder() {
  window.__touched = [];
  const wrap = (object, names) => names.forEach(name => {
    const original = object[name];
    object[name] = function (...args) { window.__touched.push(name); return original.apply(this, args); };
  });
  wrap(Storage.prototype, ["getItem", "setItem", "removeItem", "clear", "key"]);
  wrap(IDBFactory.prototype, ["open", "deleteDatabase", "databases"]);
  const fake = path => new Proxy(function () {}, {
    get: (_, key) => (key === "then" || typeof key === "symbol" ? undefined : fake(`${path}.${key}`)),
    apply: () => { window.__touched.push(path); },
  });
  for (const name of ["__TAURI__", "__TAURI_INTERNALS__"]) window[name] = fake(name);
}

test("R19: every registered screen touches no network, storage or native call", { skip }, async () => {
  assert.equal(server.address().address, "127.0.0.1");
  const first = await open();
  const screens = await first.page.evaluate(() => window.__preview.screens);
  assert.ok(await first.page.getByText(text.zh.badge).isVisible());
  assert.ok(await first.page.locator(".preview-pending li").count() > 0, "pending #110 list");
  await first.page.close();
  assert.ok(screens.length > 0);
  for (const screen of screens) {
    const { page, problems, external } = await open({ screen, init: recorder });
    const address = page.url();
    const controls = "button:not([disabled]), a[href], input, select, textarea";
    const layer = page.locator("[role=dialog], [role=alertdialog]");
    const escape = async () => {
      while (await layer.count()) {
        await page.keyboard.press("Escape");
        await layer.first().waitFor({ state: "detached" });
      }
    };
    const total = await page.locator(controls).count();
    for (let i = 0; i < total; i += 1) {
      await page.locator(controls).nth(i).click();
      if (!await layer.count()) continue;
      // Press what the layer offers, reopening it when a control closed it.
      await settle(page);
      const inside = await layer.locator(controls).count();
      for (let j = 0; j < inside; j += 1) {
        if (!await layer.count()) { await page.locator(controls).nth(i).click(); await settle(page); }
        const control = layer.locator(controls).nth(j);
        if (await control.evaluate(node => !node.closest('[style*="width: 1px"]'))) await control.click();
        await settle(page);
      }
      await escape();
    }
    assert.ok(total > 0, screen);
    assert.deepEqual(await page.evaluate(() => window.__touched), [], screen);
    assert.deepEqual([external, problems, page.url()], [[], [], address], screen);
    await page.close();
  }
});

const sources = async directory => Promise.all((await readdir(new URL(directory, root)))
  .filter(name => /\.(css|jsx|js|mjs)$/.test(name))
  .map(async name => [`${directory}${name}`, await readFile(new URL(`${directory}${name}`, root), "utf8")]));

test("R19: neither build takes in the preview", async () => {
  for (const offline of [false, true]) {
    const inputs = Object.keys((await buildUI({ offline, metafile: true })).metafile.inputs);
    assert.ok(inputs.includes("ui/bootstrap.jsx"));
    assert.deepEqual(inputs.filter(name => /tests\/preview|android-preview/.test(name)), [], `offline: ${offline}`);
  }
});

test("R19: screens come from ui/, and no look is hard-coded", async () => {
  const imports = async file => [...(await readFile(new URL(file, root), "utf8")).matchAll(/^import .*?from "([^"]+)"|^import "([^"]+)"/gm)].map(match => match[1] || match[2]);
  const registry = (await imports("tests/preview/screens.jsx")).filter(from => !from.startsWith("../../ui/"));
  assert.deepEqual(registry, ["react", "./ComponentsPage.jsx"]);
  assert.deepEqual((await imports("tests/preview/ComponentsPage.jsx")).filter(from => !from.startsWith("../../ui/")), ["react", "./text.js"]);

  const tokens = await readFile(new URL("public/tokens.css", root), "utf8");
  const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]));
  const bad = [];
  for (const [file, code] of [...await sources("ui/kit/"), ...await sources("tests/preview/")]) {
    if (!/\.(css|jsx)$/.test(file)) continue;
    // Popover.jsx is the Web kit that was here before; it is not an Android component.
    if (file.endsWith("Popover.jsx")) continue;
    const plain = code.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of plain.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:white|black)\b(?=\s*[;,)])/g)) bad.push(`${file}: ${match[0]}`);
    for (const match of plain.matchAll(/var\((--[\w-]+)/g)) if (!defined.has(match[1])) bad.push(`${file}: undefined ${match[1]}`);
    for (const match of plain.matchAll(/(border(?:-[a-z]+)*-radius|box-shadow)\s*:\s*([^;}]+)/g)) {
      const allowed = match[1] === "box-shadow" ? /^(var\(--[\w-]+(, none)?\)|none)$/ : /^((var\(--[\w-]+\)|999px|50%|0)(\s+|$))+$/;
      if (!allowed.test(match[2].trim())) bad.push(`${file}: ${match[1]}: ${match[2]}`);
    }
  }
  assert.deepEqual(bad, []);
});
