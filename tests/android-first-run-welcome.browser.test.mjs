// S-first-run: who sees the welcome screens (R2, R3 before and by choosing, R4).
import test from "node:test";
import assert from "node:assert/strict";
import { onFirstRun, skip, welcome, appReady, writes, disk, record } from "./helpers/first-run-page.mjs";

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
