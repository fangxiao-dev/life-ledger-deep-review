// The capture panel's money form in the shared preview: layout, keys and pickers. Nothing is wired or saved yet.
import assert from "node:assert/strict";
import test from "node:test";
import { open, settle, skip } from "./preview/harness.mjs";

// What the Android shell reports: the bars it has to stay clear of, and whether the keyboard is up (the page is then
// already shorter).
const SCREENS = {
  portrait: { width: 412, height: 915, top: 30, bottom: 16 },
  "landscape 915x412": { width: 915, height: 412, top: 24, bottom: 16 },
  "landscape 780x360": { width: 780, height: 360, top: 24, bottom: 16 },
  "button bar on the right": { width: 780, height: 360, top: 24, right: 48 },
  "button bar on the left": { width: 780, height: 360, top: 24, left: 48 },
  "keyboard, portrait": { width: 412, height: 615, top: 30, keyboard: true },
  "keyboard, landscape": { width: 915, height: 212, top: 24, keyboard: true },
};

async function show(screen, { state = "extras", lang = "zh", query = "", large = false } = {}) {
  const { top = 0, bottom = 0, left = 0, right = 0, keyboard = false, width, height } = screen;
  const opened = await open({ lang, width, screen: `capture&state=${state}${query}`, viewport: { width, height }, reducedMotion: "reduce" });
  await opened.page.evaluate(values => {
    const root = document.documentElement;
    for (const [name, side] of [["--ll-safe-top", "top"], ["--mobile-nav-safe-bottom", "bottom"], ["--ll-safe-left", "left"], ["--ll-safe-right", "right"]]) {
      root.style.setProperty(name, `${values[side]}px`);
    }
    root.classList.toggle("ll-keyboard-open", values.keyboard);
    if (values.large) root.dataset.fontScale = "large";
  }, { top, bottom, left, right, keyboard, large });
  await opened.page.locator(".ll-money-sheet").waitFor();
  await settle(opened.page);
  return opened;
}

// Scrolls with the wheel, as a finger would (never scrollIntoView, which also moves boxes that cannot be scrolled),
// until the item's centre is on the free part of the screen and the item is what is there.
async function reach(page, screen, item, what) {
  const { top = 0, bottom = 0, left = 0, right = 0, width, height } = screen;
  const picker = page.locator(".ll-picker-sheet");
  for (let turn = 0; turn < 20; turn += 1) {
    const box = await item.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (y > top && y < height - bottom) {
      assert.ok(x - box.width / 2 >= left - 0.5 && x + box.width / 2 <= width - right + 0.5, `${what}: clear of the side bar (${box.x}+${box.width})`);
      assert.ok(await item.evaluate((node, [px, py]) => node.contains(document.elementFromPoint(px, py)), [x, y]), `${what}: nothing covers it`);
      return { x, y };
    }
    const sheet = await picker.boundingBox();
    await page.mouse.move(sheet.x + sheet.width / 2, Math.min(height - bottom - 4, sheet.y + sheet.height / 2));
    await page.mouse.wheel(0, y - height / 2);
    await page.waitForTimeout(60);
  }
  return assert.fail(`${what}: cannot be scrolled to`);
}

const PICKERS = [
  { name: "category", trigger: page => page.locator(".ll-money-category"), items: ".kit-row", least: 17 },
  { name: "account", trigger: page => page.getByRole("button", { name: /^账户 / }), items: ".kit-row", least: 2 },
  { name: "currency", trigger: page => page.getByRole("button", { name: /^币种 / }), items: ".kit-row", least: 6 },
  { name: "date", trigger: page => page.getByRole("button", { name: /^日期 / }), items: ".ll-calendar button:not([data-disabled])", least: 26 },
];

for (const [where, screen] of Object.entries(SCREENS)) {
  test(`every picker item can be scrolled to and pressed: ${where}`, { skip }, async () => {
    const { page, problems } = await show(screen);
    for (const { name, trigger, items, least } of PICKERS) {
      await trigger(page).click();
      const picker = page.locator(".ll-picker-sheet");
      await picker.waitFor();
      await settle(page);
      const found = picker.locator(items);
      const count = await found.count();
      assert.ok(count >= least, `${name}: ${count} items`);
      for (let i = 0; i < count; i += 1) await reach(page, screen, found.nth(i), `${name} ${i}`);
      // A real press on the last one picks it and closes the picker.
      const last = await reach(page, screen, found.nth(count - 1), `${name} last`);
      await page.mouse.click(last.x, last.y);
      await picker.waitFor({ state: "detached" });
    }
    assert.deepEqual(problems, []);
    await page.close();
  });
}

test("the panel keeps every key at 48px and the save key on screen", { skip }, async () => {
  const cases = [...Object.entries(SCREENS), ["360x800, large font", { width: 360, height: 800, top: 30, bottom: 16, large: true }]];
  for (const [where, screen] of cases) {
    for (const lang of ["zh", "de"]) {
      const { page } = await show(screen, { lang, large: screen.large });
      const found = await page.evaluate(() => {
        const sheet = document.querySelector(".ll-money-sheet");
        const rect = node => node.getBoundingClientRect();
        const keys = [...sheet.querySelectorAll(".kit-key")].filter(node => rect(node).height > 0);
        const confirm = rect(sheet.querySelector(".kit-key-confirm"));
        return {
          keys: keys.length, small: keys.filter(node => rect(node).width < 47.5 || rect(node).height < 47.5).length,
          confirm: { top: confirm.top, bottom: confirm.bottom, left: confirm.left, right: confirm.right },
          sideways: document.documentElement.scrollWidth - innerWidth, top: rect(sheet).top,
          focused: document.activeElement.tagName,
        };
      });
      const at = `${where} (${lang})`;
      assert.equal(found.keys, screen.keyboard ? 1 : 16, `${at}: keys`);
      assert.equal(found.small, 0, `${at}: small keys`);
      assert.ok(found.confirm.top >= (screen.top || 0) && found.confirm.bottom <= screen.height - (screen.bottom || 0) + 0.5, `${at}: save key ${JSON.stringify(found.confirm)}`);
      assert.ok(found.confirm.left >= (screen.left || 0) && found.confirm.right <= screen.width - (screen.right || 0) + 0.5, `${at}: save key sideways`);
      assert.equal(found.sideways, 0, at);
      assert.ok(!["INPUT", "TEXTAREA"].includes(found.focused), `${at}: opening must not raise the system keyboard`);
      // Screen 06: the top edge is 88px under the status bar.
      if (where === "portrait") assert.equal(Math.round(found.top), screen.top + 88, at);
      await page.close();
    }
  }
});

test("the keys build the sum, and only the panel's own state changes", { skip }, async () => {
  for (const [lang, shown, sum] of [["zh", "15.50", "12.5 + 3"], ["de", "15,50", "12,5 + 3"]]) {
    const { page, problems } = await show(SCREENS.portrait, { state: "blank", lang });
    const press = async keys => { for (const key of keys) await page.locator(".ll-keypad button").filter({ hasText: new RegExp(`^${key}$`) }).click(); };
    await press(["1", "2", lang === "de" ? "," : "\\.", "5", "\\+", "3"]);
    assert.equal(await page.locator(".ll-money-number").textContent(), shown);
    assert.ok((await page.locator(".ll-money-expression").textContent()).endsWith(sum));
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    assert.deepEqual(problems, []);
    await page.close();
  }
});

test("the panel is a sheet layer and each picker a picker layer over it", { skip }, async () => {
  const { page } = await show(SCREENS.portrait);
  const levels = () => page.evaluate(() => window.__preview.backLevels());
  assert.deepEqual(await levels(), ["sheet"]);
  for (const { name, trigger } of PICKERS) {
    await trigger(page).click();
    await page.locator(".ll-picker-sheet").waitFor();
    assert.deepEqual(await levels(), ["sheet", "picker"], name);
    await page.keyboard.press("Escape");
    await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
    assert.deepEqual(await levels(), ["sheet"], name);
  }
  await page.keyboard.press("Escape");
  await page.locator(".ll-money-sheet").waitFor({ state: "detached" });
  assert.deepEqual(await levels(), []);
  await page.close();
});

test("while saving, nothing can be changed or sent again", { skip }, async () => {
  const { page } = await show(SCREENS.portrait, { state: "saving" });
  assert.equal(await page.locator(".ll-keypad button:not([disabled])").count(), 0);
  assert.ok(await page.locator(".ll-money-info").evaluate(node => node.inert));
  assert.ok(await page.locator(".ll-money-status[role=status]").textContent());
  await page.close();
});
