// Android shell (S-shell): no sample entry (R23), no network (R25), wide layouts (S17).
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { TABS, onAndroid, openTab } from "./helpers/android-page.mjs";

before(assertAndroidDistFresh);
const skip = !hasPlaywright;
const GOOGLE_FONTS = ["fonts.googleapis.com", "fonts.gstatic.com"]; // TKT-05 removes the request and this list, then re-verifies R25 at 0

test("R23 + R25: no sample entry anywhere, and only the known font request leaves the device", { skip }, () => onAndroid(async (page, { errors, external, url }) => {
  for (const view of TABS) {
    await openTab(page, view);
    await page.waitForTimeout(400);
  }
  await openTab(page, "today");
  await page.click(".ll-android-gear");
  await page.locator("#settingsDialog[open]").waitFor();
  assert.equal(await page.locator("#settingsLoadDemo, #demoWorkspaceNotice").count(), 0);
  const entries = await page.locator("button, a").evaluateAll(nodes => nodes.map(node => node.textContent)
    .filter(text => /载入示例|示例工作区|load sample|try the sample|Beispieldaten laden/i.test(text)));
  assert.deepEqual(entries, []);
  await page.click("#settingsBackup");
  await page.locator("#exportDialog[open]").waitFor();
  await page.waitForTimeout(1500); // idle-time script loading
  assert.deepEqual(external.filter(host => !GOOGLE_FONTS.includes(host)), []);
  assert.deepEqual(errors, []);

  // The hidden screenshot route keeps its data apart from the real record.
  const { key, record } = await page.evaluate(async () => {
    LifeLedgerData.update(data => { data.logs["2026-01-02"] = { completed: [], note: "占位" }; });
    await new Promise(resolve => setTimeout(resolve, 500));
    const key = LifeLedgerPage.page.STORAGE_KEY;
    return { key, record: LifeLedgerStateStore.getItem(key) };
  });
  assert.ok(record.includes("占位"));
  await page.goto(`${url}/?local-preview=demo-showcase-v1`);
  await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(k => LifeLedgerStateStore.getItem(k), key), record);
}));

const NOTICE = {
  zh: "这台设备里混有虚构的示例数据。要清空，请先用设置里的“导入与导出”备份，再点“清除本机数据，从空白开始”。",
  en: "Fictional sample data is mixed into the records on this device. To clear it, first back up with “Import & export” in Settings, then choose “Clear this device and start fresh” there.",
  de: "Auf diesem Gerät sind fiktive Beispieldaten untergemischt. Zum Löschen zuerst in den Einstellungen über „Import & Export“ sichern, dann dort „Gerät leeren und neu beginnen“ wählen.",
};
// The stored record without the time it was saved.
const record = page => page.evaluate(async () => {
  await LifeLedgerStateStore.flush();
  const data = JSON.parse(LifeLedgerStateStore.getItem("life-ledger-v1"));
  delete data.meta.updatedAt;
  return data;
});

for (const [lang, text] of Object.entries(NOTICE)) {
  test(`${lang}: a device still holding the sample is told so, with nothing to tap`, { skip }, () => onAndroid(async (page, { errors }) => {
    const notice = page.locator("#demoWorkspaceNotice");
    assert.equal(await notice.count(), 0);
    // A record of the user's own, written a day after seeding, so start-up keeps it all (ui/demo.js).
    await page.evaluate(async l => {
      const state = LifeLedgerDemoWorkspace.buildDemoWorkspace({ now: new Date(), lang: l, seedHabits: [] });
      state.logs["2020-01-01"] = { completed: [], note: "占位自己写的" };
      state.meta.updatedAt = Date.parse(state.meta.demo.seededAt) + 86_400_000;
      LifeLedgerStateStore.setItem("life-ledger-v1", JSON.stringify(state));
      await LifeLedgerStateStore.flush();
    }, lang);
    await page.reload();
    await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
    await notice.waitFor();
    assert.equal(await notice.locator("button, a, input, [role=button], [role=link]").count(), 0);
    assert.equal(await notice.innerText(), text);
    assert.equal(await notice.getAttribute("aria-live"), "polite");
    const before = await record(page);
    for (const view of TABS) {
      await openTab(page, view);
      await page.waitForTimeout(400);
    }
    assert.deepEqual(await record(page), before);
    assert.equal(before.logs["2020-01-01"].note, "占位自己写的");
    // The buttons the text names are the ones Settings shows.
    await page.click(".ll-android-gear");
    for (const id of ["#settingsBackupLabel", "#settingsClearLabel"]) {
      await page.locator(id).waitFor();
      assert.ok(text.includes((await page.locator(id).innerText()).trim()), `${id} in the notice`);
    }
    assert.deepEqual(errors, []);
  }, { lang }));
}

for (const [width, height] of [[915, 412], [800, 1000]]) {
  test(`S17: ${width}x${height} pages use the full width and nothing floats over the tab bar`, { skip }, () => onAndroid(async (page, { errors }) => {
    for (const view of TABS) {
      await openTab(page, view);
      await page.waitForTimeout(600);
      const layout = await page.evaluate(() => {
        const bar = document.querySelector(".ll-android-nav .kit-tabbar").getBoundingClientRect();
        const floating = [...document.querySelectorAll(".tc-edit-toggle, .tc-onboard-hint, .tc-bar")]
          .filter(node => node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          content: document.querySelector(".view.active").getBoundingClientRect().width,
          covering: floating.filter(node => node.getBoundingClientRect().bottom > bar.top).map(node => node.className),
        };
      });
      assert.equal(layout.overflow, 0, view);
      assert.ok(layout.content > width * 0.8, `${view}: content ${layout.content}px`);
      assert.deepEqual(layout.covering, [], view);
    }
    assert.deepEqual(errors, []);
  }, { width, height }));
}
