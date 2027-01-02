// The mood and habits section and its three shared controls in the shared preview. Nothing is wired yet.
import assert from "node:assert/strict";
import test from "node:test";
import { open, settle, skip } from "./preview/harness.mjs";

// What the Android shell reports: the bars to stay clear of, and whether the keyboard is up (the page is then shorter).
const SCREENS = {
  "portrait 412x915": { width: 412, height: 915, top: 30, bottom: 16 },
  "360x800 large text": { width: 360, height: 800, top: 30, bottom: 16, large: true },
  "landscape 915x412, bar on the right": { width: 915, height: 412, top: 24, right: 48 },
  "keyboard, portrait": { width: 412, height: 615, top: 30, keyboard: true },
  "keyboard, landscape": { width: 915, height: 212, top: 24, keyboard: true },
};
const PORTRAIT = SCREENS["portrait 412x915"];

async function show(screen, query = "screen=mood&state=blank", lang = "zh") {
  const { top = 0, bottom = 0, left = 0, right = 0, keyboard = false, large = false, width, height } = screen;
  const opened = await open({ lang, width, screen: query.replace("screen=", ""), viewport: { width, height }, reducedMotion: "reduce" });
  await opened.page.evaluate(values => {
    const root = document.documentElement;
    for (const [name, side] of [["--ll-safe-top", "top"], ["--mobile-nav-safe-bottom", "bottom"], ["--ll-safe-left", "left"], ["--ll-safe-right", "right"]]) {
      root.style.setProperty(name, `${values[side]}px`);
    }
    root.classList.toggle("ll-keyboard-open", values.keyboard);
    if (values.large) root.dataset.fontScale = "large";
  }, { top, bottom, left, right, keyboard, large });
  await settle(opened.page);
  return opened;
}

const changes = page => page.evaluate(() => window.__changes || []);
const levels = page => page.evaluate(() => window.__preview.backLevels());
const stored = page => page.evaluate(async () => localStorage.length + sessionStorage.length + (await indexedDB.databases()).length);
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const sub = page => page.locator(".ll-mood-sub");

// Scrolls with the wheel, as a finger would, until the item's centre is free on screen and the item is what is there.
async function reach(page, screen, item, what) {
  const { top = 0, bottom = 0, left = 0, right = 0, width, height } = screen;
  for (let turn = 0; turn < 40; turn += 1) {
    const box = await item.boundingBox();
    assert.ok(box.width >= 48 && box.height >= 48, `${what}: at least 48 (${box.width}x${box.height})`);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const free = y > top && y < height - bottom && await item.evaluate((node, [px, py]) => node.contains(document.elementFromPoint(px, py)), [x, y]);
    if (free) {
      assert.ok(box.x >= left - 0.5 && box.x + box.width <= width - right + 0.5, `${what}: clear of the side bar (${box.x}+${box.width})`);
      return { x, y };
    }
    const area = await item.evaluate(node => {
      const rect = (node.closest(".ll-mood-scroll") || node.closest(".kit-sheet")).getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    const middle = area.y + Math.min(area.height, height - area.y) / 2;
    await page.mouse.move(area.x + area.width / 2, middle);
    await page.mouse.wheel(0, Math.sign(y - middle) * Math.max(20, Math.min(Math.abs(y - middle), area.height / 2)));
    await page.waitForTimeout(60);
  }
  return assert.fail(`${what}: cannot be scrolled to`);
}

for (const [where, screen] of Object.entries(SCREENS)) {
  test(`every control can be scrolled to and pressed: ${where}`, { skip }, async () => {
    const { page, problems } = await show(screen, "screen=mood&state=design");
    const panel = page.locator(".ll-money-sheet");
    const controls = panel.locator(".ll-mood-head button, .ll-mood-card, .ll-mood-reason, .ll-habit, .ll-photo-chip, .ll-mood-note textarea");
    const count = await controls.count();
    assert.equal(count, 1 + 3 + 1 + 7 + 1 + 1, "date, moods, reason, habits, note, photo");
    for (let i = 0; i < count; i += 1) await reach(page, screen, controls.nth(i), `control ${i}`);
    await reach(page, screen, panel.locator(".ll-mood-submit"), "submit");
    // A real press on the last habit, then the sheet over the panel.
    const habit = await reach(page, screen, panel.locator(".ll-habit").last(), "last habit");
    await page.mouse.click(habit.x, habit.y);
    assert.equal((await changes(page)).length, 1);
    const photo = await reach(page, screen, panel.locator(".ll-photo-attached"), "photo");
    await page.mouse.click(photo.x, photo.y);
    await sub(page).waitFor();
    await settle(page);
    const inSheet = sub(page).locator(".ll-photo-frame, .ll-photo-actions button, .ll-mood-primary");
    assert.equal(await inSheet.count(), 4);
    for (let i = 0; i < 4; i += 1) await reach(page, screen, inSheet.nth(i), `photo sheet ${i}`);
    assert.deepEqual(problems, []);
    await page.close();
  });
}

test("mood, reason, habits and note report once each, keep the reason and write nothing", { skip }, async () => {
  const { page, problems } = await show(PORTRAIT);
  const submit = button(page, "完成记录");
  assert.equal(await submit.isDisabled(), true, "nothing changed yet");
  await button(page, "平静").click();
  assert.equal(await submit.isDisabled(), false);
  await button(page, "添加心情原因（选填）").click();
  await sub(page).waitFor();
  assert.deepEqual(await levels(page), ["sheet", "picker"], "the reason sheet is a Back layer above the panel");
  await page.getByRole("textbox", { name: "心情原因", exact: true }).fill("好");
  await button(sub(page), "完成").click();
  await sub(page).waitFor({ state: "detached" });
  assert.deepEqual(await levels(page), ["sheet"]);
  await button(page, "低落").click();
  await button(page, "原因 · 好").waitFor();
  await button(page, "低落").click(); // cancels the mood
  await button(page, "原因 · 好").waitFor();
  await button(page, "运动").click();
  await button(page, "运动").click();
  await page.getByRole("textbox", { name: /写一句此刻/ }).fill("记");
  const seen = await changes(page);
  assert.deepEqual(seen.map(c => [c.mood, c.reason, c.completed.join(), c.note]), [
    ["平静", "", "", ""], ["平静", "好", "", ""], ["低落", "好", "", ""], ["", "好", "", ""], ["", "好", "h3", ""], ["", "好", "", ""], ["", "好", "", "记"],
  ]);
  assert.equal(await stored(page), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

test("photo control: add, fit, focus and remove report once each; Back layers come and go", { skip }, async () => {
  const { page, problems } = await show(PORTRAIT, "screen=photos&count=2");
  const chooser = page.waitForEvent("filechooser");
  await button(page, "添加照片").click();
  await (await chooser).setFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("x") });
  assert.equal(await button(page, "添加照片").isDisabled(), true, "three photos: no more");
  await page.getByText("这一天已经保存了三张照片。").waitFor();
  assert.equal((await changes(page)).length, 1);
  await button(page, "编辑照片 1").click();
  await sub(page).waitFor();
  assert.deepEqual(await levels(page), ["picker"]);
  await button(sub(page), "显示完整照片").click();
  await button(sub(page), "填满画框").waitFor();
  const frame = sub(page).getByRole("button", { name: "照片焦点" });
  await settle(page);
  const box = await frame.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 6 });
  await page.mouse.up();
  await frame.press("ArrowLeft");
  await button(sub(page), "删除照片").click();
  await page.getByRole("alertdialog").waitFor();
  assert.deepEqual(await levels(page), ["sheet", "dialog"], "Back takes the question first");
  await page.keyboard.press("Escape"); // cancel, as Back does
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  assert.equal((await changes(page)).length, 4, "cancel reports nothing");
  await button(sub(page), "删除照片").click();
  await button(page.getByRole("alertdialog"), "删除照片").click();
  await sub(page).waitFor({ state: "detached" });
  assert.deepEqual(await levels(page), []);
  const seen = await changes(page);
  assert.deepEqual(seen.map(c => c.type), ["add", "fit", "focus", "focus", "remove"]);
  assert.deepEqual(seen.slice(1), [
    { type: "fit", id: "p1", fit: "contain" }, { type: "focus", id: "p1", x: 30, y: 40 }, { type: "focus", id: "p1", x: 25, y: 40 }, { type: "remove", id: "p1" },
  ]);
  assert.equal(await stored(page), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

test("a day with three photos cannot take another; a failed photo can be retried", { skip }, async () => {
  const full = await show(PORTRAIT, "screen=mood&state=full");
  assert.equal(await button(full.page, "添加照片").isDisabled(), true);
  await full.page.getByText("这一天已经保存了三张照片。").waitFor();
  await full.page.close();
  const failed = await show(PORTRAIT, "screen=mood&state=photofail");
  await button(failed.page, "重试").click();
  assert.deepEqual(await changes(failed.page), [{ type: "retry" }]);
  await failed.page.close();
});

test("changed note asks first and Back writes nothing; saving locks the panel", { skip }, async () => {
  const asked = await show(PORTRAIT, "screen=mood&state=conflict");
  const dialog = asked.page.getByRole("alertdialog");
  await button(asked.page, "完成记录").click();
  await dialog.waitFor();
  assert.deepEqual(await levels(asked.page), ["sheet", "dialog"]);
  await asked.page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await changes(asked.page), []);
  assert.equal(await asked.page.locator(".ll-money-sheet").count(), 1, "the panel stays");
  await asked.page.close();
  const { page } = await show(PORTRAIT, "screen=mood&state=saving");
  await page.getByText("仍在保存").waitFor();
  const panel = page.locator(".ll-money-sheet");
  assert.equal(await panel.locator(".ll-segmented-wide").evaluate(node => node.inert), true, "the sections cannot be switched");
  for (const item of await panel.locator(".ll-mood button:not(.ll-habit-slot, [role=tab]), .ll-mood textarea").all()) assert.equal(await item.isDisabled(), true, await item.textContent());
  await page.close();
});

test("a restored draft: how many photos the day has is in sight without scrolling", { skip }, async () => {
  for (const lang of ["zh", "en", "de"]) {
    const { page } = await show(PORTRAIT, "screen=mood&state=restored", lang);
    const [line, area] = await page.evaluate(() => [".ll-photo-note", ".ll-mood-scroll"].map(selector => document.querySelector(selector).getBoundingClientRect().bottom));
    assert.ok(line <= area, `${lang}: the line ends at ${line}, the form at ${area}`);
    await page.close();
  }
});

test("screen readers get a name for every control", { skip }, async () => {
  for (const lang of ["zh", "en", "de"]) {
    const { page, problems } = await show(PORTRAIT, "screen=mood&state=design", lang);
    const unnamed = await page.locator(".ll-money-sheet :is(button, textarea)").evaluateAll(nodes => nodes
      .filter(node => !(node.getAttribute("aria-label") || node.textContent.trim())).map(node => node.outerHTML));
    assert.deepEqual(unnamed, []);
    assert.equal(await page.getByRole("button", { pressed: true }).count(), 6, "mood and five habits say they are on");
    assert.deepEqual(problems, []);
    await page.close();
  }
});
