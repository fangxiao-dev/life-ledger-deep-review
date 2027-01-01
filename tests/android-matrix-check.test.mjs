// The list and the judging of scripts/android-matrix-check.mjs (the emulator steps are run by hand).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { CHECKS, KILL_CHECKS, androidMatrixScreens, comboId, conditions, judgeReading, parseArgs, registerProblems, summarize, textProblems } from "../scripts/android-matrix-check.mjs";

test("the list has the four screens, each with a way in, a ready mark and an approved design", () => {
  assert.deepEqual(androidMatrixScreens.map(screen => screen.id), ["01", "02", "04", "06"]);
  for (const screen of androidMatrixScreens) {
    for (const key of ["ready", "root", "primary", "design"]) assert.ok(screen[key], `${screen.id} ${key}`);
    assert.ok(Array.isArray(screen.open) && Array.isArray(screen.ellipsis), screen.id);
    for (const item of [...screen.ellipsis, ...screen.rows]) assert.ok(item.selector && item.reason, `${screen.id}: an exception without a reason`);
    for (const lang of ["zh", "en", "de"]) assert.ok(screen.title(lang), `${screen.id} ${lang}`);
    for (const file of [`screens-png/${screen.design}.png`, `screens-html/${screen.design}.html`]) {
      assert.ok(existsSync(new URL(`../docs/android-design/${file}`, import.meta.url)), file);
    }
    assert.ok(screen.group === "welcome" ? screen.afterKill : screen.dirty && screen.kept, `${screen.id}: the killed-process case`);
  }
});

test("three languages, three widths, two themes and three text sizes; a filter narrows, a typo is refused", () => {
  assert.equal(conditions().length, 3 * 3 * 2 * 3);
  assert.equal(new Set(conditions().map(c => JSON.stringify(c))).size, 54);
  assert.equal(conditions({ lang: ["zh"], width: ["360"] }).length, 6);
  assert.throws(() => conditions({ lang: ["fr"] }));
  assert.deepEqual(parseArgs(["--screen", "01,02"]).screens.map(s => s.id), ["01", "02"]);
  assert.throws(() => parseArgs(["--screen", "05"]));
  assert.throws(() => parseArgs(["--screens", "01"]));
});

const want = { lang: "de", theme: "dark", width: 360, height: 800, size: "app-large", title: "Titel", safe: { top: 24, bottom: 16 } };
const textBox = (rect, clips = []) => ({ text: "Wort", rects: [{ left: 10, top: 100, right: 100, bottom: 120, ...rect }], clips, ellipsis: false });
const good = () => ({
  ready: true, lang: "de-DE", theme: "dark", width: 360, height: 800, fontScale: 1.2, textZoom: 1,
  background: "rgb(20, 24, 22)", overflow: 0, ellipsis: [], boxes: [{ ...textBox(), text: "Titel …" }, textBox()],
  primary: { left: 20, top: 700, right: 340, bottom: 760, hit: true },
});
const red = reading => Object.entries(judgeReading(reading, want)).filter(([, problem]) => problem).map(([name]) => name);

test("a good reading passes every check, one that was not read fails every check", () => {
  assert.deepEqual(Object.keys(judgeReading(good(), want)), CHECKS.filter(name => name !== "screenshot"));
  assert.deepEqual(red(good()), []);
  for (const nothing of [null, {}, { ready: false }]) assert.deepEqual(red(nothing), CHECKS.filter(name => name !== "screenshot"));
});

test("each fault turns its own check red", () => {
  for (const [check, change] of [
    ["screen", { boxes: [textBox()] }], ["screen", { boxes: [{ ...textBox(), text: "Titel", rects: [] }, textBox()] }], ["language", { lang: "en" }], ["theme", { theme: "light" }], ["theme", { background: "rgb(250, 250, 250)" }],
    ["theme", { background: "rgba(0, 0, 0, 0)" }], ["width", { width: 412 }], ["size", { fontScale: 1 }], ["size", { textZoom: 1.3 }],
    ["overflow", { overflow: 3 }], ["overflow", { overflow: undefined }], ["text", { ellipsis: ["Wo…"] }],
    ["text", { boxes: [...good().boxes, textBox({ right: 380 })] }], ["primary", { primary: null }],
    ["primary", { primary: { left: 20, top: 750, right: 340, bottom: 798, hit: true } }],
    ["primary", { primary: { left: 20, top: 700, right: 340, bottom: 760, hit: false } }],
  ]) assert.deepEqual(red({ ...good(), ...change }), [check], `${check} ${JSON.stringify(change)}`);
});

test("text: cut by a parent, off the screen or under a bar is reported; scrolled out of view is not", () => {
  const view = { width: 360, height: 800 }, safe = { top: 24, bottom: 16 };
  const problems = (rect, clips) => textProblems([textBox(rect, clips)], view, safe).join();
  const frame = mode => ({ left: 0, top: 50, right: 360, bottom: 600, x: "hidden", y: mode });
  assert.equal(problems({}), "");
  assert.match(problems({ right: 370 }), /leaves the screen/);
  assert.match(problems({ top: 5, bottom: 20 }), /system bar/);
  assert.match(problems({ top: 770, bottom: 795 }), /system bar/);
  assert.match(problems({ top: 590, bottom: 620 }, [frame("hidden")]), /cut by its parent/);
  assert.equal(problems({ top: 590, bottom: 620 }, [frame("scroll")]), "");
  assert.equal(problems({ top: 900, bottom: 920 }, [frame("scroll")]), "");
  assert.match(problems({ right: 370 }, [{ ...frame("scroll"), x: "scroll" }]), /cut by its parent/);
  // A registered row that can be pushed: what is off its edge is not cut, what shows of it still has to be on the screen.
  const row = { ...frame("scroll"), x: "row", y: "scroll" };
  assert.equal(problems({ left: 340, right: 420 }, [row]), "");
  assert.match(problems({ left: 340, right: 420 }, [{ ...row, right: 400 }]), /leaves the screen/);
  assert.match(problems({ left: 340, right: 420 }, [row, { ...frame("hidden"), right: 350 }]), /cut by its parent/);
  assert.equal(textProblems([{ ...textBox({ right: 370 }, [frame("scroll")]), ellipsis: true }], view, safe).length, 0);
  assert.match(textProblems([textBox()], view, {}).join(), /not read/);
});

test("a screen needs a comparison with every difference settled", () => {
  assert.equal(registerProblems({}, "01").length, 1);
  assert.equal(registerProblems({ "01": { reviewed: false, differences: [] } }, "01").length, 1);
  assert.deepEqual(registerProblems({ "01": { reviewed: true, differences: [] } }, "01"), []);
  const entry = differences => ({ "01": { reviewed: true, differences } });
  assert.deepEqual(registerProblems(entry([{ difference: "a", status: "removed" }, { difference: "b", status: "accepted", reason: "r" }]), "01"), []);
  assert.equal(registerProblems(entry([{ difference: "a", status: "open" }, { difference: "b", status: "accepted" }, {}]), "01").length, 3);
  assert.equal(registerProblems(entry([{ difference: " ", status: "removed" }, { difference: "b", status: "accepted", reason: " " }]), "01").length, 2);
  const file = JSON.parse(readFileSync(new URL("../scripts/android-matrix-differences.json", import.meta.url), "utf8"));
  for (const id of Object.keys(file)) assert.ok(androidMatrixScreens.some(screen => screen.id === id), id);
});

test("a missing combination, killed case or assertion fails the run", () => {
  const screens = androidMatrixScreens.slice(0, 1), conds = conditions({ lang: ["zh"], width: ["360"], size: ["normal"] });
  const passed = names => Object.fromEntries(names.map(name => [name, ""]));
  const all = () => [...conds.map(c => ({ id: comboId(screens[0], c), checks: passed(CHECKS) })), { id: "01-kill", kill: true, checks: passed(KILL_CHECKS) }];
  assert.equal(summarize(all(), screens, conds).ok, true);
  assert.equal(summarize(all().slice(1), screens, conds).ok, false);
  assert.equal(summarize(all().slice(0, -1), screens, conds).ok, false);
  // Something else in its place, or the same case twice.
  assert.equal(summarize([{ ...all()[0], id: "01-other" }, ...all().slice(1)], screens, conds).ok, false);
  const two = androidMatrixScreens.slice(0, 2), both = two.flatMap(screen => conds.map(c => ({ id: comboId(screen, c), checks: passed(CHECKS) })));
  const kill = id => ({ id, kill: true, checks: passed(KILL_CHECKS) });
  assert.equal(summarize([...both, kill("01-kill"), kill("02-kill")], two, conds).ok, true);
  assert.equal(summarize([...both, kill("01-kill"), kill("01-kill")], two, conds).ok, false);
  const fewer = all();
  delete fewer[0].checks.text;
  assert.equal(summarize(fewer, screens, conds).ok, false);
  const failed = all();
  failed[0].checks.overflow = "3 px";
  assert.equal(summarize(failed, screens, conds).ok, false);
  assert.equal(summarize([], [], []).ok, false);
});
