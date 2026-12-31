// The capture panel's money form in the shared preview: layout, keys, sections and pickers. Nothing is wired yet.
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
  // The 17 expense categories, the five used lately listed first.
  { name: "category", trigger: page => page.locator(".ll-money-category"), items: ".kit-row", least: 17 },
  // Account, manual rate and "remember": two accounts, the rate field and the check box. Picking in it keeps it open.
  { name: "more", trigger: page => page.getByRole("button", { name: /更多/ }), items: ".kit-row, .ll-money-rate, .ll-money-learn", least: 4, stays: true },
  { name: "currency", trigger: page => page.getByRole("button", { name: /^币种 / }), items: ".kit-row", least: 6 },
  { name: "date", trigger: page => page.getByRole("button", { name: /^日期 / }), items: ".ll-calendar button:not([data-disabled])", least: 26 },
];

for (const [where, screen] of Object.entries(SCREENS)) {
  test(`every picker item can be scrolled to and pressed: ${where}`, { skip }, async () => {
    const { page, problems } = await show(screen);
    for (const { name, trigger, items, least, stays } of PICKERS) {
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
      if (stays) await page.keyboard.press("Escape");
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

test("categories: recent first, the search finds all three names and never takes focus by itself", { skip }, async () => {
  const { page, problems } = await show(SCREENS.portrait);
  await page.locator(".ll-money-category").click();
  const picker = page.locator(".ll-picker-sheet");
  await picker.waitFor();
  await settle(page);
  assert.notEqual(await page.evaluate(() => document.activeElement.tagName), "INPUT");
  const headings = picker.locator(".ll-picker-group");
  assert.equal(await headings.first().textContent(), "最近");
  assert.equal(await picker.locator("section:not([role])").first().locator(".kit-row").count(), 5);
  const search = picker.getByRole("searchbox");
  for (const query of ["超市", "groceries", "Lebensmittel"]) {
    await search.fill(query);
    assert.deepEqual(await picker.locator(".kit-row-title").allTextContents(), ["超市买菜"], query);
    assert.ok(!(await headings.allTextContents()).includes("最近"), query);
  }
  await search.fill("zzz");
  assert.equal(await picker.locator(".ll-picker-none").textContent(), "没有匹配的类别");
  await search.fill("超市");
  await picker.locator(".kit-row").click();
  await picker.waitFor({ state: "detached" });
  assert.match(await page.locator(".ll-money-category").textContent(), /超市买菜/);
  // The next opening starts without a search.
  await page.locator(".ll-money-category").click();
  await picker.waitFor();
  assert.equal(await picker.getByRole("searchbox").inputValue(), "");
  assert.deepEqual(problems, []);
  await page.close();
});

for (const where of ["keyboard, portrait", "keyboard, landscape"]) {
  test(`with the search focused and the keyboard up every result can be pressed: ${where}`, { skip }, async () => {
    const screen = SCREENS[where];
    const { page } = await show(screen);
    await page.locator(".ll-money-category").click();
    const picker = page.locator(".ll-picker-sheet");
    await picker.waitFor();
    await settle(page);
    const search = picker.getByRole("searchbox");
    const field = await reach(page, screen, search, "search");
    await page.mouse.click(field.x, field.y);
    await page.keyboard.type("保险");
    const found = picker.locator(".kit-row");
    assert.equal(await found.count(), 2);
    for (let i = 0; i < 2; i += 1) await reach(page, screen, found.nth(i), `result ${i}`);
    const last = await reach(page, screen, found.nth(1), "last result");
    await page.mouse.click(last.x, last.y);
    await picker.waitFor({ state: "detached" });
    await page.close();
  });
}

test("three sections: money first; focus opens the timer instead of a section", { skip }, async () => {
  const { page } = await show(SCREENS.portrait);
  const tab = name => page.getByRole("tab", { name });
  assert.equal(await tab("记一笔 €").getAttribute("aria-selected"), "true");
  await tab("心情与习惯").click();
  assert.equal(await page.locator(".ll-money").count(), 0);
  await tab("记一笔 €").click();
  assert.equal(await page.locator(".ll-money-number").textContent(), "12.34");
  await tab("专注计时").click();
  await page.locator(".ll-money-sheet").waitFor({ state: "detached" });
  await page.close();
});

test("account, rate and remember are behind More", { skip }, async () => {
  const { page } = await show(SCREENS.portrait);
  await page.getByRole("button", { name: /更多/ }).click();
  const picker = page.locator(".ll-picker-sheet");
  await picker.waitFor();
  assert.deepEqual([await picker.locator(".kit-row").count(), await picker.locator(".ll-money-rate").count(), await picker.locator(".ll-money-learn").count()], [2, 1, 1]);
  await page.close();
});

const keyOf = (page, face) => page.locator(".ll-keypad button").filter({ hasText: new RegExp(`^${face}$`) });
const amountOf = page => page.locator(".ll-money-number").textContent();
const sumOf = async page => (await page.locator(".ll-money-expression").textContent()).replace(/^\S+ /, "");

test("a decimal too many never appears; a change of currency cuts the sum for good", { skip }, async () => {
  const { page, problems } = await show(SCREENS.portrait, { state: "blank" });
  for (const face of ["4", "\\.", "8", "0", "9", "\\+", "7", "\\.", "7", "0", "1"]) await keyOf(page, face).click();
  assert.equal(await sumOf(page), "4.80 + 7.70");
  assert.equal(await amountOf(page), "12.50");
  const currency = async code => {
    await page.getByRole("button", { name: /^币种 / }).click();
    await page.locator(".ll-picker-sheet .kit-row").filter({ hasText: code }).click();
    await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  };
  await currency("JPY");
  assert.deepEqual([await sumOf(page), await amountOf(page)], ["4 + 7", "11"]);
  assert.ok(await keyOf(page, "\\.").isDisabled(), "no decimal point in yen");
  await currency("EUR");
  assert.deepEqual([await sumOf(page), await amountOf(page)], ["4 + 7", "11.00"]);
  assert.deepEqual(problems, []);
  await page.close();
});

// A disabled button still gets the pointer's press (React hands it on), and these keys act on it.
test("a disabled key, a digit or the decimal point in yen, neither types nor moves", { skip }, async () => {
  const press = async (page, face) => {
    const box = await keyOf(page, face).boundingBox();
    await page.evaluate(() => { window.__animations.length = 0; });
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(100);
    return page.evaluate(() => window.__animations.filter(item => item.target.includes("kit-key")).length);
  };
  const reading = await show(SCREENS.portrait, { state: "reading" });
  assert.ok(await keyOf(reading.page, "5").isDisabled());
  assert.deepEqual([await press(reading.page, "5"), await amountOf(reading.page)], [0, "0"]);
  await reading.page.close();

  // Typing would take the message away, also where the character itself is refused.
  const yen = await show(SCREENS.portrait, { state: "blank" });
  await yen.page.getByRole("button", { name: /^币种 / }).click();
  await yen.page.locator(".ll-picker-sheet .kit-row").filter({ hasText: "JPY" }).click();
  await yen.page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  await yen.page.locator("[data-money-save]").click();
  await yen.page.locator(".ll-money-error").waitFor();
  assert.ok(await keyOf(yen.page, "\\.").isDisabled());
  assert.deepEqual([await press(yen.page, "\\."), await yen.page.locator(".ll-money-error").count()], [0, 1]);
  assert.ok(await press(yen.page, "5") > 0, "an enabled key does move: the count sees it");
  assert.equal(await amountOf(yen.page), "5");
  await yen.page.close();
});

test("a restored expression with a decimal too many shows what would be booked", { skip }, async () => {
  for (const [lang, sum, total] of [["zh", "1.23 + 2.5", "3.73"], ["de", "1,23 + 2,5", "3,73"]]) {
    const { page } = await show(SCREENS.portrait, { state: "stale", lang });
    assert.deepEqual([await sumOf(page), await amountOf(page)], [sum, total]);
    await page.close();
  }
});

// The panel itself, as after opening it.
const focusPanel = page => page.locator(".ll-money-sheet .kit-sheet-body").focus();
const submits = page => page.locator(".preview-page").getAttribute("data-submits").then(Number);
async function paste(page, text) {
  await page.evaluate(value => navigator.clipboard.writeText(value), text);
  await page.keyboard.press("ControlOrMeta+V");
}
async function openWithClipboard(options) {
  const opened = await show(SCREENS.portrait, options);
  await opened.page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  return opened;
}

test("a physical keyboard writes the amount under the keypad's rules", { skip }, async () => {
  const { page, problems } = await show(SCREENS.portrait, { state: "blank", lang: "de" });
  await page.keyboard.type("12,5+3.999");
  assert.deepEqual([await sumOf(page), await amountOf(page)], ["12,5 + 3,99", "16,49"]);
  await page.keyboard.press("Backspace");
  await page.keyboard.type("-1x");
  assert.equal(await sumOf(page), "12,5 + 3,9 − 1");
  // A key button that has the focus does not stop digits.
  await keyOf(page, "7").click();
  await page.keyboard.type("5");
  assert.equal(await sumOf(page), "12,5 + 3,9 − 175");
  assert.equal(await submits(page), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

test("Enter saves once; on a button it is that button's", { skip }, async () => {
  const { page } = await show(SCREENS.portrait, { state: "blank" });
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  assert.equal(await submits(page), 1, "from the panel");
  await page.keyboard.type("6");
  await page.locator(".kit-key-confirm").focus();
  await page.keyboard.press("Enter");
  assert.equal(await submits(page), 2, "from the save key, not twice");
  await keyOf(page, "7").focus();
  await page.keyboard.press("Enter");
  assert.deepEqual([await submits(page), await amountOf(page)], [2, "7"]);
  await page.getByRole("button", { name: /^币种 / }).focus();
  await page.keyboard.press("Enter");
  await page.locator(".ll-picker-sheet").waitFor();
  assert.equal(await submits(page), 2);
  await page.close();
});

test("text fields and pickers keep their own keys and paste", { skip }, async () => {
  const { page } = await openWithClipboard({ state: "foreign" });
  const untouched = async where => assert.deepEqual([await amountOf(page), await submits(page)], ["12.34", 0], where);
  for (const [where, field] of [["note", ".ll-money-note input"]]) {
    await page.locator(field).focus();
    await page.keyboard.type("5");
    await paste(page, "9");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator(field).inputValue(), "5", where);
    await untouched(where);
  }
  // The rate field is behind "More"; typing there stays there.
  await page.getByRole("button", { name: /更多/ }).click();
  const rate = page.locator(".ll-picker-sheet .ll-money-rate input");
  await rate.fill("");
  await rate.focus();
  await page.keyboard.type("5");
  await paste(page, "9");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  assert.equal(await rate.inputValue(), "5");
  await untouched("rate");
  await page.keyboard.press("Escape");
  await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  for (const trigger of [page.locator(".ll-money-category"), page.getByRole("button", { name: /^币种 / })]) {
    await trigger.click();
    await page.locator(".ll-picker-sheet").waitFor();
    await settle(page);
    await page.keyboard.type("5");
    await page.keyboard.press("Backspace");
    await paste(page, "9");
    await untouched("picker");
    await page.keyboard.press("Escape");
    await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  }
  await page.close();
});

test("nothing from a keyboard or the clipboard while saving", { skip }, async () => {
  const { page } = await openWithClipboard({ state: "saving" });
  await focusPanel(page);
  await page.keyboard.type("5");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await paste(page, "99");
  assert.deepEqual([await amountOf(page), await submits(page)], ["12.34", 0]);
  await page.close();
});

test("a paste replaces the amount, or says it is none and leaves it", { skip }, async () => {
  for (const [lang, whole, cents, error] of [["de", "1239", "1239,50", "Zwischenablage"], ["en", "1239", "1239.50", "clipboard"], ["zh", "1239", "1239.50", "剪贴板"]]) {
    const { page, problems } = await openWithClipboard({ state: "calc", lang });
    await paste(page, "1.239");
    assert.equal(await amountOf(page), whole, lang);
    assert.equal(await page.locator(".ll-money-expression").count(), 0, "the sum is replaced, not extended");
    await paste(page, "1.239,50");
    assert.equal(await amountOf(page), cents, lang);
    for (const bad of ["abc", "-5"]) {
      await paste(page, bad);
      assert.equal(await amountOf(page), cents, `${lang} ${bad}`);
      assert.ok((await page.locator(".ll-money-error").textContent()).includes(error), `${lang} ${bad}`);
    }
    await paste(page, "7");
    assert.equal(await page.locator(".ll-money-error").count(), 0);
    assert.deepEqual(problems, []);
    await page.close();
  }
});
