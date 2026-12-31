// S-first-run: who sees the welcome screens (R2, R3 before and by choosing, R4).
import test from "node:test";
import assert from "node:assert/strict";
import { onFirstRun, skip, welcome, appReady, writes, disk, record } from "./helpers/first-run-page.mjs";
import { fingers, lateClicks } from "./helpers/late-click.mjs";
import { nativeBridge } from "./helpers/android-page.mjs";

const button = (page, name) => page.getByRole("button", { name });
const defaultCategories = page => page.evaluate(() => window.LifeLedgerLedger.normalize(undefined, { lang: "zh" }).categories.length);

test("R3: a new user sees the welcome screens and nothing is written until a choice", { skip }, () => onFirstRun(async page => {
  await welcome(page);
  await button(page, "继续").click();
  await button(page, "开始使用").waitFor();
  assert.equal(await page.locator(".view, .ll-android-nav").count(), 0, "the old pages are not mounted");
  // Leaving the page must not flush anything either.
  await page.evaluate(() => { window.dispatchEvent(new Event("pagehide")); });
  await page.waitForTimeout(800);
  await page.reload();
  await welcome(page);
  assert.equal(await page.getByText("记录当下，理解过去").count(), 1, "starts from screen 1 again");
  assert.deepEqual([await writes(page), await disk(page)], ["", null]);
}));

for (const [name, choose] of [
  ["Skip", page => button(page, "跳过").click()],
  ["Get started", async page => { await button(page, "继续").click(); await button(page, "开始使用").dblclick(); }],
]) {
  test(`R3: ${name} stores one record without habits and with the full default ledger, then opens Today`, { skip }, () => onFirstRun(async page => {
    await welcome(page);
    await choose(page);
    await appReady(page);
    const stored = await record(page);
    assert.deepEqual([stored.habits, stored.ledger.transactions], [[], []]);
    assert.equal(stored.ledger.categories.length, await defaultCategories(page));
    assert.equal(await writes(page), "put;", "one write, however often it is tapped");
    assert.equal(await page.evaluate(() => [document.body.dataset.activeView, window.LifeLedgerData.read().habits.length].join()), "today,0");
    await page.reload();
    await appReady(page);
    assert.equal(await page.locator("main.welcome").count(), 0);
  }));
}

test("R3: a failed write stays on the welcome screen, says so, and leaves no record", { skip }, () => onFirstRun(async (page, { errors }) => {
  await welcome(page);
  await button(page, "继续").click();
  await page.evaluate(() => sessionStorage.setItem("fail", "1"));
  await button(page, "开始使用").click();
  await page.getByRole("alert").filter({ hasText: "没能存到这台手机上" }).waitFor();
  assert.equal(await disk(page), null);
  await page.reload();
  await welcome(page);
  assert.equal(await disk(page), null);
  assert.ok(errors.every(message => message.includes("saving on this device failed") || message.includes("IndexedDB")), errors.join());
  await button(page, "跳过").click();
  await appReady(page);
  assert.deepEqual((await record(page)).habits, []);
}, { expectErrors: true }));

for (const [system, lang, label] of [["zh-CN", "zh", "继续"], ["en-US", "en", "Continue"], ["de-DE", "de", "Weiter"], ["fr-FR", "en", "Continue"]]) {
  test(`R4: system language ${system} gives ${lang}, on the welcome screens and in the app`, { skip }, () => onFirstRun(async page => {
    await welcome(page);
    assert.equal(await page.locator("main.welcome").getAttribute("lang"), lang);
    await button(page, label).waitFor();
    await page.getByRole("button", { name: { zh: "跳过", en: "Skip", de: "Überspringen" }[lang] }).click();
    await appReady(page);
    assert.equal(await page.evaluate(() => window.LifeLedgerShellFacts().lang), lang);
    assert.equal(await page.evaluate(() => localStorage.getItem("life-ledger-language")), null, "following the system stores no choice");
  }, { locale: system }));
}

test("R4: a stored choice wins over the system language", { skip }, () => onFirstRun(async page => {
  await appReady(page);
  assert.equal(await page.evaluate(() => window.LifeLedgerShellFacts().lang), "de");
}, { locale: "zh-CN", record: '{"habits":[],"meta":{"starterPackVersion":2}}', init: () => {
  localStorage.setItem("life-ledger-language", "de");
  localStorage.setItem("life-ledger-language-preference-set", "true");
} }));

// The native bridge with one JSON file to pick, so that the confirmation can open.
function pickingBridge(json) {
  const bytes = new TextEncoder().encode(json);
  let sent = false;
  Object.assign(window.LifeLedgerAndroidBackup, {
    pickImport: async () => { sent = false; return { uri: "file", displayName: "one.json" }; },
    documentLength: async () => ({ length: bytes.length }),
    openRead: async () => { sent = false; return { handle: 1 }; },
    readChunk: async () => (sent ? { done: true } : (sent = true, { done: false, data: btoa(String.fromCharCode(...bytes)) })),
    closeRead: async () => ({}),
  });
}
const listening = page => page.waitForFunction(() => window.backListeners() === 1);
const silent = page => page.waitForFunction(() => window.backListeners() === 0);
const press = page => page.evaluate(() => window.pressBack());

test("AC-14: Back cancels the confirmation, returns from screen 2, and leaves the app from screen 1", { skip }, () => onFirstRun(async page => {
  await welcome(page);
  // Screen 1: nothing registered, the system default applies.
  await page.waitForFunction(() => document.documentElement.lang === "zh");
  await page.waitForTimeout(500);
  assert.equal(await press(page), "exit");
  await button(page, "继续").click();
  await listening(page);
  await button(page, "导入备份").click();
  await page.getByRole("alertdialog").waitFor();
  assert.equal(await press(page), "handled");
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  await page.getByRole("alert").filter({ hasText: "没有导入任何内容" }).waitFor();
  await listening(page);
  assert.equal(await press(page), "handled");
  await button(page, "继续").waitFor();
  await silent(page);
  assert.equal(await press(page), "exit");
  assert.deepEqual([await writes(page), await disk(page)], ["", null]);
}, { init: `(${nativeBridge})(); (${pickingBridge})(${JSON.stringify('{"habits":[],"logs":{}}')});` }));

// Every button of the foot, and the top row, stay whole and clear of the system bars.
const hidden = (page, insets) => page.evaluate(({ top, bottom, left = 0, right = 0 }) => [...document.querySelectorAll(".welcome-foot button, .welcome-top button")].filter(node => {
  const box = node.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return box.top < top || box.bottom > innerHeight - bottom || box.left < left || box.right > innerWidth - right || !node.contains(hit);
}).map(node => node.textContent || node.className), insets);
// What the native shell sets on a phone: upright with a gesture bar, and in landscape with three buttons on the side.
const SCREENS = [
  [412, 915, { top: 40, bottom: 48 }], [360, 800, { top: 40, bottom: 48 }],
  [915, 412, { top: 24, bottom: 0, left: 0, right: 48 }], [780, 360, { top: 24, bottom: 0, left: 48, right: 0 }],
];
const phone = (page, insets) => page.evaluate(({ top, bottom, left = 0, right = 0 }) => {
  const style = document.documentElement.style;
  for (const [name, value] of [["--ll-safe-top", top], ["--mobile-nav-safe-bottom", bottom], ["--ll-safe-left", left], ["--ll-safe-right", right]]) style.setProperty(name, `${value}px`);
}, insets);
const largeText = page => page.evaluate(() => {
  const nodes = [...document.querySelectorAll(".welcome, .welcome *")];
  const sizes = nodes.map(node => parseFloat(getComputedStyle(node).fontSize));
  nodes.forEach((node, i) => { node.style.fontSize = `${sizes[i] * 1.3}px`; });
});

for (const [locale, next, importName, theme] of [["zh-CN", "继续", "导入备份", "light"], ["en-US", "Continue", "Import backup", "dark"], ["de-DE", "Weiter", "Sicherung importieren", "light"]]) {
  test(`safe areas ${locale} ${theme}: the buttons stay in view with a notice and large text, upright and in landscape`, { skip }, () => onFirstRun(async page => {
    await welcome(page);
    // The display setting of the 2001002 release; the second pass below adds the system's font size on top.
    await page.evaluate(() => { document.documentElement.dataset.fontScale = "large"; });
    for (const [width, height, insets] of SCREENS) {
      const at = `${width}x${height}`;
      await page.setViewportSize({ width, height });
      await phone(page, insets);
      assert.deepEqual(await hidden(page, insets), [], `screen 1, ${at}`);
      await button(page, next).click();
      await button(page, importName).click(); // no file is picked: a notice appears
      await page.getByRole("alert").waitFor();
      assert.deepEqual(await hidden(page, insets), [], `screen 2 with notice, ${at}`);
      await largeText(page);
      assert.deepEqual(await hidden(page, insets), [], `screen 2, system large text, ${at}`);
      await page.locator(".welcome-back").click();
      await largeText(page);
      assert.deepEqual(await hidden(page, insets), [], `screen 1, system large text, ${at}`);
    }
  }, { locale, theme, init: nativeBridge }));
}

test("safe areas on the reload screen: text and button stay clear of the bars, and a very short screen scrolls", { skip }, () => onFirstRun(async page => {
  await page.locator("main.welcome-reload").waitFor();
  await page.evaluate(() => { document.documentElement.dataset.fontScale = "large"; });
  await largeText(page);
  const outside = insets => page.evaluate(({ top, bottom, left = 0, right = 0 }) => [...document.querySelectorAll(".welcome-reload > *")].filter(node => {
    const box = node.getBoundingClientRect();
    return box.top < top || box.bottom > innerHeight - bottom || box.left < left || box.right > innerWidth - right;
  }).map(node => node.textContent), insets);
  for (const [width, height, insets] of SCREENS) {
    await page.setViewportSize({ width, height });
    await phone(page, insets);
    assert.deepEqual(await outside(insets), [], `${width}x${height}`);
  }
  // Shorter than any phone, so that the content overflows: both ends can still be scrolled to.
  await page.setViewportSize({ width: 640, height: 200 });
  const reached = await page.evaluate(() => [...document.querySelectorAll(".welcome-reload > *")].map(node => {
    node.scrollIntoView({ block: "center" });
    const box = node.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  }));
  assert.deepEqual(reached, [true, true]);
}, { record: '{"logs":{}}', init: nativeBridge }));

// ui/android/native.js starts with the script, before the first screen is chosen: its insets reach both screens.
for (const [name, record, stored] of [["welcome screens", undefined, null], ["unreadable-record screen", '{"logs":{}}', '{"logs":{}}']]) {
  test(`native shell on the ${name}: insets arrive and the record is left alone`, { skip }, () => onFirstRun(async page => {
    await page.locator("main.welcome").waitFor();
    await page.evaluate(() => dispatchEvent(new CustomEvent("life-ledger-insets", { detail: { top: 30, right: 0, bottom: 48, left: 0, keyboard: 0 } })));
    assert.deepEqual(await page.evaluate(() => {
      const box = getComputedStyle(document.querySelector("main.welcome"));
      return [document.documentElement.style.getPropertyValue("--ll-safe-top"), box.paddingBottom];
    }), ["30px", name === "welcome screens" ? "48px" : "72px"]);
    assert.equal(await disk(page), stored);
  }, { record, init: nativeBridge }));
}

// Android 9 sends the system's click after the library has clicked for the finger (helpers/late-click.mjs). Page 2 has
// "import a backup" where page 1 had "continue": that second click would open the system's file picker unasked.
test("Android 9: a late system click does not press the button that took its place", { skip }, () => onFirstRun(async page => {
  await welcome(page);
  const hand = await fingers(page);
  const click = await hand.tap(button(page, "继续"));
  await button(page, "开始使用").waitFor();
  await page.waitForTimeout(600); // the page has come in
  await click();
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.__picked), 0, "no picker was asked for");
  assert.equal(await writes(page), "");
}, { init: `(${nativeBridge})(); window.__picked = 0; window.LifeLedgerAndroidBackup.pickImport = () => { window.__picked += 1; }; (${lateClicks})();` }));
