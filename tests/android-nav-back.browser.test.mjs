// Android shell, system Back (spec 3.3, R7): the old pages' popups really are found and closed one per press, and
// the ui/kit pieces register themselves. Back is Tauri's event, faked by nativeBridge; the emulator check does the
// real one.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid, openTab } from "./helpers/android-page.mjs";

before(assertAndroidDistFresh);
const skip = !hasPlaywright;
// The old history guard pushed an entry to get Back at all: count every push.
const countPushes = () => {
  window.historyPushes = 0;
  const push = history.pushState.bind(history);
  history.pushState = (...args) => { window.historyPushes++; push(...args); };
};
const android = run => onAndroid(async (page, context) => {
  await run(page, context);
  assert.equal(await page.evaluate(() => window.historyPushes), 0, "no history entry on Android");
  assert.deepEqual(context.errors, []);
}, { init: `(${nativeBridge})(); (${countPushes})();` });

const listening = page => page.waitForFunction(() => backListeners() === 1, null, { timeout: 5000 });
const press = async (page, times = 1) => {
  await listening(page);
  // In one task: nothing on the page gets a turn in between.
  assert.deepEqual(await page.evaluate(n => Array.from({ length: n }, () => pressBack()), times), Array(times).fill("handled"));
};
const gone = (page, selector) => page.locator(selector).first().waitFor({ state: "hidden", timeout: 5000 });
const shown = (page, selector) => page.locator(selector).first().waitFor({ timeout: 5000 });
const view = page => page.evaluate(() => document.body.dataset.activeView);
const leaves = async page => {
  await page.waitForFunction(() => backListeners() === 0, null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => pressBack()), "exit");
};

const addEntry = () => window.LifeLedgerData.update(data => {
  const core = window.LifeLedgerLedger;
  const ledger = core.normalize(data.ledger || core.emptyLedger(), { lang: "zh" });
  const category = ledger.categories.find(item => item.kind === "expense" && !item.isGroup);
  const today = new Date().toLocaleDateString("sv-SE");
  data.ledger = core.addTransaction(ledger, { accountId: ledger.accounts[0].id, categoryId: category.id, amountMinor: -100, date: today, note: "Lidl" }).ledger;
});

test("#107: category picker over the Money sheet, three presses in a row, then the system default", { skip }, () => android(async page => {
  await openTab(page, "ledger");
  await page.evaluate(addEntry);
  await page.evaluate(() => LifeLedgerLoadMoney());
  await openTab(page, "today");
  await openTab(page, "ledger");
  await page.locator("#ledgerView [data-tx-row]").first().click(); // editing still uses the old sheet
  await shown(page, "#moneySheetRoot.money-open .money-sheet");
  await page.locator("#moneySheetRoot [data-picker-btn]").first().click();
  await shown(page, "#moneyPickerPanel");
  await press(page, 3);
  await page.waitForFunction(() => document.body.dataset.activeView === "today", null, { timeout: 5000 });
  await gone(page, "#moneyPickerPanel");
  assert.equal(await page.locator("#moneySheetRoot.money-open").count(), 0);
  await leaves(page);
}));

test("Money: category editor → list → settings closes; the filter panel and the filters are layers of their own", { skip }, () => android(async page => {
  await openTab(page, "ledger");
  await page.locator("#ledgerView [data-filter=search]").fill("x");
  await page.locator("#ledgerView [data-filter-open]").click();
  await shown(page, ".money-filter-pop");
  await page.locator("#ledgerView [data-money-settings]").first().click();
  await page.locator("#moneySheetRoot [data-open-categories]").click();
  await page.locator("#moneySheetRoot [data-cat-edit]").first().click();
  await shown(page, "#moneySheetRoot [data-cat-back]");
  await press(page);
  await shown(page, "#moneySheetRoot [data-cat-edit]");
  assert.equal(await page.locator("#moneySheetRoot.money-open").count(), 1);
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#moneySheetRoot.money-open"));
  assert.equal(await page.locator(".money-filter-pop").count(), 1, "closing the sheet leaves the filter panel");
  assert.equal(await page.locator("#ledgerView [data-filter=search]").inputValue(), "x", "and the filters");
  await press(page);
  await gone(page, ".money-filter-pop");
  assert.equal(await view(page), "ledger");
  await press(page);
  await page.waitForFunction(() => document.body.dataset.activeView === "today", null, { timeout: 5000 });
  await leaves(page);
}));

test("Money: the import wizard and the merchant icon chooser", { skip }, () => android(async page => {
  await openTab(page, "ledger");
  await page.locator("#ledgerView [data-money-import]").first().click();
  await shown(page, "#moneyImportSheetRoot.money-open .money-sheet");
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#moneyImportSheetRoot.money-open"));
  await page.evaluate(addEntry);
  await openTab(page, "today");
  await openTab(page, "ledger");
  await page.locator("#ledgerView [data-tx-row]").first().click();
  await page.locator("#moneySheetRoot.money-open [data-icon-note]").click(); // the chooser over the edit sheet
  await shown(page, "#moneyIconPicker");
  await press(page);
  await page.locator("#moneyIconPicker").waitFor({ state: "detached" });
  assert.equal(await page.locator("#moneySheetRoot.money-open").count(), 1);
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#moneySheetRoot.money-open"));
  assert.equal(await view(page), "ledger");
}));

test("habit dialog: the icon picker closes first and what was typed stays; then menu and inspector picker", { skip }, () => android(async page => {
  await openTab(page, "habits");
  await page.locator("#addHabitButton").click();
  await page.locator('#habitForm input[name="name"]').fill("placeholder");
  await page.locator("#iconPickerTrigger").click();
  await shown(page, "#iconPickerPopover");
  await press(page);
  await gone(page, "#iconPickerPopover");
  assert.equal(await page.locator('#habitForm input[name="name"]').inputValue(), "placeholder");
  await page.locator("#colorPickerTrigger").click();
  await press(page);
  await gone(page, "#colorPickerPopover");
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#habitDialog").open);
  await page.locator("#habitsView .habit-settings-main").first().click({ button: "right" });
  await shown(page, "#habitContextMenu");
  await press(page);
  await gone(page, "#habitContextMenu");
  await page.locator("#inspectorIconPickerTrigger").click();
  await shown(page, "#inspectorIconPickerPopover");
  await press(page);
  await gone(page, "#inspectorIconPickerPopover");
  assert.equal(await view(page), "habits");
}));

test("Today: library over card edit mode, the spending sheet, a reason dialog over the day drawer", { skip }, () => android(async page => {
  await page.locator("#tcEditToggle").click();
  await page.locator(".tc-bar .tc-add-btn").click();
  await shown(page, "#tcLibrary[open]");
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#tcLibrary[open]") && document.querySelector("#todayView.tc-editing"));
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#todayView.tc-editing"));
  await leaves(page);
  await page.evaluate(() => LifeLedgerTodayCards.show("spending"));
  await page.locator('[data-card="spending"] .tc-card-hit').click({ position: { x: 60, y: 16 } });
  await shown(page, ".ll-money-sheet");
  await press(page);
  await page.locator(".ll-money-sheet").waitFor({ state: "detached" });
  await page.evaluate(() => LifeLedgerData.update(data => { data.logs["2026-01-02"] = { completed: [], note: "placeholder", mood: "很好" }; }));
  await openTab(page, "timeline");
  await page.locator("[data-feed-open]").first().click();
  await shown(page, "#dayDrawer.open");
  await page.locator("#drawerMemoryEdit").click();
  await shown(page, "#moodReasonDialog[open]");
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#moodReasonDialog").open);
  assert.equal(await page.locator("#dayDrawer.open").count(), 1);
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#dayDrawer.open"));
  assert.equal(await view(page), "timeline");
}));

test("settings close on Back; a reload with them open leaves no stale listener", { skip }, () => android(async page => {
  await page.click(".ll-android-gear");
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#settingsDialog").open);
  await page.click(".ll-android-gear");
  await listening(page);
  await page.reload();
  await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => pressBack()), "exit");
}));

test("ui/kit sheet, confirm dialog and popover register while open", { skip }, async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const source = `
    import React, { useRef, useState } from "react";
    import { createRoot } from "react-dom/client";
    import { backLayers } from "./ui/back-layers.js";
    import { BottomSheet } from "./ui/kit/BottomSheet.jsx";
    import { ConfirmDialog } from "./ui/kit/ConfirmDialog.jsx";
    import { useDismiss } from "./ui/kit/Popover.jsx";
    function Popover({ open, close }) {
      const ref = useRef(null);
      return <div ref={ref} {...useDismiss(ref, open, close)}>popover</div>;
    }
    function App() {
      const [open, setOpen] = useState({});
      window.show = name => setOpen(value => ({ ...value, [name]: true }));
      const close = name => () => setOpen(value => ({ ...value, [name]: false }));
      return <>
        <BottomSheet open={!!open.sheet} onOpenChange={close("sheet")} title="Sheet" closeLabel="Close">body</BottomSheet>
        <ConfirmDialog open={!!open.dialog} title="Title" body="Body" confirm="Yes" cancel="No" onConfirm={() => {}} onCancel={close("dialog")} />
        <Popover open={!!open.picker} close={close("picker")} />
      </>;
    }
    window.layers = () => backLayers().map(layer => layer.level);
    window.closeLayer = level => backLayers().find(layer => layer.level === level).close();
    createRoot(document.body.appendChild(document.createElement("div"))).render(<App />);`;
  const { outputFiles } = await build({
    stdin: { contents: source, resolveDir: root, loader: "jsx" }, bundle: true, write: false, jsx: "automatic",
    outdir: join(root, "unused"), define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent",
  });
  await onAndroid(async (page, { errors }) => {
    await page.addScriptTag({ content: outputFiles.find(file => file.path.endsWith(".js")).text });
    for (const level of ["sheet", "dialog", "picker"]) {
      await page.evaluate(name => show(name), level);
      await page.waitForFunction(name => layers().join() === name, level);
      await page.evaluate(name => closeLayer(name), level);
      await page.waitForFunction(() => layers().length === 0);
    }
    assert.deepEqual(errors, []);
  });
});

test("Money: a recurring item's sheet, which has no Escape handler of its own, closes too", { skip }, () => android(async page => {
  await page.evaluate(() => LifeLedgerData.update(data => {
    const core = LifeLedgerLedger;
    const ledger = core.normalize(data.ledger || core.emptyLedger(), { lang: "zh" });
    const category = ledger.categories.find(item => item.kind === "expense" && !item.isGroup && !item.archived);
    ledger.recurring = [{ id: "rent", label: "placeholder", note: "placeholder", amountMinor: -500, currency: "EUR",
      categoryId: category.id, accountId: ledger.accounts[0].id, day: 1, dayOfMonth: 1, cadence: "monthly", startDate: "2026-01-01" }];
    data.ledger = ledger;
  }));
  await openTab(page, "ledger");
  await page.locator('#ledgerView [data-recurring-id="rent"]').click();
  await shown(page, "#moneySheetRoot.money-open .money-sheet");
  await press(page);
  await page.waitForFunction(() => !document.querySelector("#moneySheetRoot.money-open"));
  assert.equal(await view(page), "ledger");
}));
