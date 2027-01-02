// The old pages read the Android platform layer too: their controls must keep a boundary at least as clear as
// without it. "Without" is the same page with data-android-app taken off, which undoes the layer and the
// Android-only rules of ui/android/shell.css.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { onAndroid, openTab } from "./helpers/android-page.mjs";

before(assertAndroidDistFresh);

// Contrast of each control's boundary (its border or its fill) against what lies around it.
const boundaries = (page, selector) => page.evaluate(selector => {
  const paint = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const over = colours => {
    paint.clearRect(0, 0, 1, 1);
    for (const colour of colours) { paint.fillStyle = colour; paint.fillRect(0, 0, 1, 1); }
    return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const lum = c => c.map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  return [...document.querySelectorAll(selector)].filter(node => node.getClientRects().length).map(node => {
    const around = [];
    for (let at = node.parentElement; at; at = at.parentElement) around.unshift(getComputedStyle(at).backgroundColor);
    around.unshift(getComputedStyle(document.documentElement).getPropertyValue("--paper"));
    const style = getComputedStyle(node);
    const outside = over(around);
    const fill = ratio(over([...around, style.backgroundColor]), outside);
    const border = parseFloat(style.borderTopWidth) ? ratio(over([...around, style.backgroundColor, style.borderTopColor]), outside) : 1;
    return { name: `${node.id || node.className} ${node.textContent.trim().slice(0, 12)}`, ratio: Math.max(fill, border) };
  });
}, selector);

async function notWorse(page, selector) {
  await page.waitForTimeout(600);
  const after = await boundaries(page, selector);
  await page.evaluate(() => document.documentElement.removeAttribute("data-android-app"));
  await page.waitForTimeout(600); // the buttons fade between colours
  const was = await boundaries(page, selector);
  await page.evaluate(() => document.documentElement.setAttribute("data-android-app", ""));
  assert.ok(after.length > 0, selector);
  assert.deepEqual(after.filter((row, i) => row.ratio < was[i].ratio - 0.01).map(row => `${row.name}: ${row.ratio.toFixed(2)}`), []);
}

const skip = !hasPlaywright;
const addEntry = () => window.LifeLedgerData.update(data => {
  const core = window.LifeLedgerLedger;
  const ledger = core.normalize(data.ledger || core.emptyLedger(), { lang: "zh" });
  const category = ledger.categories.find(item => item.kind === "expense" && !item.isGroup);
  const today = new Date().toLocaleDateString("sv-SE");
  data.ledger = core.addTransaction(ledger, { accountId: ledger.accounts[0].id, categoryId: category.id, amountMinor: -100, date: today, note: "placeholder" }).ledger;
});
test("light: the old secondary buttons, settings rows and backup tabs keep their shape", { skip }, () => onAndroid(async page => {
  await openTab(page, "ledger");
  await notWorse(page, "#ledgerView .secondary-button:not([aria-pressed=true])");
  await page.click(".ll-android-gear");
  await notWorse(page, "#settingsDialog .settings-action");
  await page.click("#settingsBackup");
  await notWorse(page, "#exportDialog .secondary-button, #exportDialog .backup-tabs");
}));

test("dark: the old form fields keep their outline", { skip }, () => onAndroid(async page => {
  await openTab(page, "ledger");
  await notWorse(page, "#ledgerView :is(.money-input, .money-select)");
  await page.evaluate(addEntry); // the entry sheet itself is replaced on Android; editing still uses the old form
  await openTab(page, "today"); // the Money page repaints when it is opened
  await openTab(page, "ledger");
  await page.locator("#ledgerView [data-tx-row]").first().click();
  await page.locator("#moneySheetRoot .money-picker-btn").waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await notWorse(page, "#moneySheetRoot :is(input:not([type=checkbox]), select, .money-picker-btn)");
}, { theme: "dark" }));

test("dark: the import sheet's drop zone and later step circles keep their outline", { skip }, () => onAndroid(async page => {
  await openTab(page, "ledger");
  await page.locator("#ledgerView [data-money-import]").first().click();
  await page.locator(".money-import-drop").waitFor();
  await notWorse(page, ".money-import-drop, .money-import-step:not(.is-on)");
}, { theme: "dark" }));
