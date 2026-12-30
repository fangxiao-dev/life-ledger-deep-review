// Android shell, R30 (S1, S3, S7, S16): the current page, the past-day way back and the jumps to pages Android lacks.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { onAndroid, openTab, pastDate, ready, selectedTab, TABS } from "./helpers/android-page.mjs";

before(assertAndroidDistFresh);
const skip = !hasPlaywright;
// What makes the page treat itself as the Android app, so hardware Back is handled (ui/android-back.js).
const nativeBridge = () => {
  window.__TAURI__ = { core: { invoke: async () => null } };
  window.LifeLedgerAndroidBackup = { pickImport() {}, pickExport() {} };
};
const view = page => page.evaluate(() => document.body.dataset.activeView);

test("S1: a full redraw keeps the tab, and Back then returns to Today instead of leaving", { skip }, () => onAndroid(async (page, { errors, url }) => {
  for (const tab of ["ledger", "timeline", "habits"]) {
    await openTab(page, tab);
    await page.evaluate(() => LifeLedgerPage.renderAll());
    await page.waitForTimeout(100);
    assert.equal(await view(page), tab);
    assert.equal(await selectedTab(page), TABS.indexOf(tab));
    // The Back guard adds its history entry on the next frame after the tab changes.
    await page.waitForFunction(() => history.state?.llBack, null, { timeout: 5000 });
    await page.goBack();
    await page.waitForFunction(() => document.body.dataset.activeView === "today", null, { timeout: 5000 })
      .catch(() => assert.fail(`Back from ${tab} did not return to Today (${page.url()})`));
    assert.equal(page.url(), `${url}/`);
    assert.equal(await selectedTab(page), 0);
    // The old guard gives a layer 300 ms to close; a tab opened inside that window counts as a refused close (TKT-04).
    await page.waitForTimeout(500);
  }
  assert.deepEqual(errors, []);
}, { init: nativeBridge }));

test("S3 + S2: after a cold start the habit carousel holds the fixture's habits; the card title opens Habits", { skip }, () => onAndroid(async (page, { errors }) => {
  await page.evaluate(() => LifeLedgerData.update(data => { data.habits = data.habits.slice(0, 5); }));
  await page.waitForTimeout(500);
  await page.reload();
  await ready(page);
  assert.equal(await page.locator("#todayHabits .habit-card").count(), 5);
  await page.locator("#foundationsCardHit").click({ position: { x: 60, y: 12 } }); // the carousel covers its middle
  assert.equal(await view(page), "habits");
  await page.waitForFunction(() => document.querySelector('.ll-android-nav .kit-tab[aria-current="page"]')?.textContent === "习惯");
  assert.deepEqual(errors, []);
}));

test("S16: a past day offers “back to today”, by button and by tapping Today again", { skip }, () => onAndroid(async (page, { errors }) => {
  const back = page.locator(".ll-android-back-today");
  const past = await pastDate(page);
  for (const leave of [() => back.click(), () => page.locator(".ll-android-nav .kit-tab").first().click()]) {
    assert.equal(await back.count(), 0);
    await page.locator(`[data-card="rhythm"] button[data-date="${past}"]`).click();
    await back.waitFor();
    await leave();
    await back.waitFor({ state: "detached" });
    const habit = page.locator("#todayHabits .habit-card:not(.completed)").first();
    const id = await habit.getAttribute("data-id");
    await habit.click();
    await page.waitForFunction(habitId => Object.values(LifeLedgerData.read().logs).some(log => log.completed?.includes(habitId)), id);
    const logged = await page.evaluate(([habitId, pastKey]) => {
      const now = new Date().toLocaleDateString("sv"), logs = LifeLedgerData.read().logs;
      return { today: Boolean(logs[now]?.completed.includes(habitId)), past: Boolean(logs[pastKey]?.completed.includes(habitId)) };
    }, [id, past]);
    assert.deepEqual(logged, { today: true, past: false });
  }
  assert.deepEqual(errors, []);
}));

test("S7: Today's cards that opened Review open History", { skip }, () => onAndroid(async (page, { errors }) => {
  await page.evaluate(() => localStorage.setItem("life-ledger-web-today-cards-v4",
    JSON.stringify([{ id: "rhythm", size: "M", hidden: false }, { id: "sleep", size: "M", hidden: false }])));
  await page.reload();
  await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
  for (const card of ["rhythm", "sleep"]) {
    await openTab(page, "today");
    await page.locator(`[data-card="${card}"] .tc-card-hit`).click({ position: { x: 80, y: 16 } }); // inner buttons cover the middle
    assert.equal(await view(page), "timeline", card);
    assert.ok((await page.locator("#timelineView").innerText()).trim().length > 20, card);
  }
  assert.deepEqual(errors, []);
}));

const month = page => page.evaluate(() => LifeLedgerPage.page.cursor.getMonth());
async function assertStays(page, button) {
  const feed = () => page.locator("#timelineView").innerText();
  const before = { month: await month(page), text: await feed() };
  await page.locator(button).first().click();
  await page.waitForTimeout(200);
  assert.equal(await view(page), "timeline", button);
  assert.deepEqual({ month: await month(page), text: await feed() }, before, button);
}

test("S7: History's week and month entries and empty buttons stay put", { skip }, () => onAndroid(async (page, { errors }) => {
  await openTab(page, "timeline");
  for (const [mode, empty] of [["周度", "#journalEmptyOpenWeek"], ["月度", "#journalEmptyOpenReview"]]) {
    await page.locator("#timelineView").getByText(mode, { exact: true }).click();
    await page.locator(empty).waitFor();
    await assertStays(page, empty);
  }
  await page.evaluate(() => LifeLedgerData.update(data => {
    const d = new Date(), key = new Date(d.getFullYear(), d.getMonth() - 2, 10, 12).toLocaleDateString("sv");
    const week = LifeLedgerPage.page.selectedWorkspaceWeek;
    data.logs[key] = { completed: [], note: "占位随记" };
    data.reviews = { ...data.reviews, [key.slice(0, 7)]: "占位月记" };
    data.weeklyOutputs = { ...data.weeklyOutputs, [week]: "占位周记" };
  }));
  for (const mode of ["周度", "月度"]) {
    await page.locator("#timelineView").getByText("日度", { exact: true }).click();
    await page.locator("#timelineView").getByText(mode, { exact: true }).click();
    await page.locator("[data-feed-open]").first().waitFor();
    await assertStays(page, "[data-feed-open]");
  }
  // renderReview() is still reachable from shared code (e.g. a finished focus session): without its page it must not throw.
  await page.evaluate(() => { LifeLedgerPage.renderReview(); });
  assert.deepEqual(errors, []);
}));
