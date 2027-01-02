// R18: motion parameters, one haptic per trigger, reduced motion, and a missing or failing bridge.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { open, drag, openSheet, settle, sheetOf, skip } from "./preview/harness.mjs";
import { MOTION } from "../ui/kit/motion.js";
import { text } from "./preview/text.js";

// The tests only share the browser; each has its own page.
describe("R18", { concurrency: true }, () => {
// One entry per motion a user can trigger here: what to do and which haptics it must send.
const TRIGGERS = [
  ["capture", page => page.locator("[data-kit=tabbar] [data-kit=add]").click(), ["CONTEXT_CLICK"]],
  ["capture close", async page => { await page.keyboard.press("Escape"); await sheetOf(page).waitFor({ state: "detached" }); }, []],
  ["habit", page => page.getByRole("button", { name: "habit", exact: true }).click(), ["CONFIRM"]],
  ["tab", page => page.locator("[data-kit=tab]").nth(1).click(), ["CLOCK_TICK"]],
  ["same tab", page => page.locator("[data-kit=tab][aria-current=page]").click(), []],
  ["key", page => page.locator(".preview-page > .preview-keypad .kit-key-digit").first().click(), ["KEYBOARD_TAP"]],
  ["save key", page => page.locator(".preview-page > .preview-keypad .kit-key-confirm").click(), ["KEYBOARD_TAP", "CONFIRM"]],
  ["list", page => page.getByRole("button", { name: "list", exact: true }).click(), ["REJECT"]],
  ["list insert", page => page.getByRole("button", { name: "list enter", exact: true }).click(), []],
  ["push", page => page.getByRole("button", { name: "push", exact: true }).click(), []],
  ["splash", page => page.getByRole("button", { name: "splash", exact: true }).click(), []],
  ["splash skip", page => page.getByRole("button", { name: "splash skip", exact: true }).click(), ["CLOCK_TICK"]],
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

test("R18: the eight motions carry the specified durations, curves and haptics", () => {
  const spatial = "cubic-bezier(0.38, 1.21, 0.22, 1)";
  const fast = "cubic-bezier(0.42, 1.67, 0.21, 0.9)";
  const slow = "cubic-bezier(0.39, 1.29, 0.35, 0.98)";
  const effects = "cubic-bezier(0.34, 0.8, 0.34, 1)";
  const fastEffects = "cubic-bezier(0.31, 0.94, 0.34, 1)";
  const actual = Object.fromEntries(Object.entries(MOTION).map(([name, motion]) => [name, Object.fromEntries(Object.entries(motion)
    .map(([key, value]) => [key, Array.isArray(value) ? value.map(track => `${track.duration} ${track.easing}`) : value]))]));
  assert.deepEqual(actual, {
    capture: { behind: [`500 ${spatial}`], haptic: { behind: "CONTEXT_CLICK" } },
    habit: { hold: 160, enter: [`350 ${fast}`], haptic: { enter: "CONFIRM" } },
    tab: { enter: [`350 ${fast}`, `150 ${fastEffects}`], haptic: { enter: "CLOCK_TICK" } },
    sheet: { enter: [`500 ${spatial}`], exit: [`240 ${effects}`], haptic: { snap: "TEXT_HANDLE_MOVE" } },
    keypad: { enter: [`120 ${fastEffects}`], digit: [`260 ${fast}`], haptic: { enter: "KEYBOARD_TAP", commit: "CONFIRM" } },
    list: { enter: [`420 ${spatial}`], exit: [`220 ${effects}`], undo: [`420 ${spatial}`], haptic: { exit: "REJECT", undo: "CLOCK_TICK" } },
    push: { enter: [`380 ${spatial}`], haptic: {} },
    splash: {
      hold: 2500, enter: [`650 ${slow}`], text: [`650 ${slow}`], exit: [`320 ${effects}`], skip: [`320 ${effects}`],
      haptic: { skip: "CLOCK_TICK" },
    },
  });
});

test("R18: each motion sends its haptic exactly once, and animates", { skip }, async () => {
  const { page, problems } = await open();
  await page.evaluate(() => window.__preview.setHaptics(type => window.__haptics.push(type)));
  const moving = { capture: 500, "list insert": 420, splash: 650, "splash skip": 320, habit: 350, tab: 350, key: 120, list: 220, push: 380, "sheet open": 500, "sheet rebound": 500, "sheet drag close": 240 };
  await runTriggers(page, (name, haptics, seen) => {
    assert.deepEqual(seen.haptics, haptics, name);
    // On a drag that closes, the first animation is the spring back that the exit then takes over.
    const own = seen.animations[name === "sheet drag close" ? 1 : 0];
    if (moving[name]) assert.equal(own?.duration, moving[name], `${name}: duration`);
    if (name !== "capture") return;
    const behind = seen.animations.filter(animation => animation.target === "preview-page");
    assert.deepEqual(behind.map(animation => [animation.duration, animation.easing, ...Object.entries(animation.frames).flat(2)]), [
      [500, "cubic-bezier(0.38, 1.21, 0.22, 1)", "transform", "none", "scale(0.96)"],
      [500, "cubic-bezier(0.38, 1.21, 0.22, 1)", "borderRadius", "0px", "20px"],
    ], "the page behind the capture panel");
  });
  assert.deepEqual(problems, []);
  await page.close();
});

for (const [name, options, prepare] of [
  ["the media query", { reducedMotion: "reduce" }],
  ["html.motion-reduced", {}, () => document.documentElement.classList.add("motion-reduced")],
  ["html.motion-off", {}, () => document.documentElement.classList.add("motion-off")],
]) {
  test(`R18: reduced motion by ${name} only fades for 150ms`, { skip }, async () => {
    const { page, problems } = await open(options);
    if (prepare) await page.evaluate(prepare);
    await page.evaluate(() => window.__preview.setHaptics(type => window.__haptics.push(type)));
    let animated = 0;
    await runTriggers(page, async (trigger, haptics, seen) => {
      assert.deepEqual(seen.haptics, haptics, trigger);
      for (const { frames, duration } of seen.animations) {
        assert.deepEqual(Object.keys(frames).filter(key => key !== "offset"), ["opacity"], trigger);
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
  await Promise.all(["none", "throws", "rejects"].map(async bridge => {
    const { page, problems } = await open();
    await page.evaluate(kind => {
      window.__haptics = [];
      if (kind === "throws") window.__preview.setHaptics(() => { throw new Error("no"); });
      if (kind === "rejects") window.__preview.setHaptics(() => Promise.reject(new Error("no")));
    }, bridge);
    // "+" must really open its panel: the following "capture close" step would pass without one.
    let opened = 0;
    await runTriggers(page, async name => {
      if (name !== "capture") return;
      await sheetOf(page).waitFor({ timeout: 5000 });
      opened += 1;
    });
    assert.equal(opened, 1, `${bridge}: "+" opened the panel`);
    assert.equal(await page.locator("[data-kit=tab][aria-current=page] .kit-tab-label").textContent(), text.zh.nav[1], bridge);
    assert.equal(await page.locator(".preview-page > .preview-amount").textContent(), "", `${bridge}: the save key still cleared the amount`);
    assert.deepEqual(problems, [], bridge);
    await page.close();
  }));
});

  test("undo brings back a row that has played its exit, finished or not", { skip }, async () => {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      const { page, problems } = await open({ reducedMotion });
      for (const wait of [true, false]) {
        const found = await page.evaluate(async finish => {
          const row = document.querySelector("[data-motion=sample]");
          const done = list => Promise.all(list.map(controls => controls.finished));
          const look = () => ["clipPath", "opacity", "transform"].map(key => getComputedStyle(row)[key]);
          const leaving = window.__preview.runMotion(row, "list", "exit");
          if (finish) await done(leaving);
          await done(window.__preview.runMotion(row, "list", "undo"));
          // Motion writes the last frame inline on the finish event, one frame after the promise.
          await new Promise(resolve => setTimeout(resolve, 300));
          return { look: look(), inline: row.getAttribute("style") || "" };
        }, wait);
        assert.deepEqual(found, { look: ["none", "1", "none"], inline: "" }, `${reducedMotion}, exit finished: ${wait}`);
      }
      assert.deepEqual(problems, []);
      await page.close();
    }
  });
});
