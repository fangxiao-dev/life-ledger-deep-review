// Android shell, R30 (S4, S5, S6, S17): toasts and dialogs still have someone drawing them, and pages clear the bar.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { onAndroid, openTab, TABS } from "./helpers/android-page.mjs";

before(assertAndroidDistFresh);
const skip = !hasPlaywright;

test("S4: an aborted save shows a toast", { skip }, () => onAndroid(async page => {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      this.transaction.abort();
      return request;
    };
  });
  await page.locator("#todayHabits .habit-card").first().click();
  // The habit's own toast comes first; the failure arrives when the transaction has aborted.
  await page.locator("#toast.show p", { hasText: "保存失败" }).waitFor({ timeout: 5000 });
}));

test("S4: deleting a habit can be undone from the toast", { skip }, () => onAndroid(async (page, { errors }) => {
  page.on("dialog", dialog => dialog.accept());
  const ids = () => page.evaluate(() => LifeLedgerData.read().habits.map(habit => habit.id));
  await openTab(page, "habits");
  const before = await ids();
  await page.locator(`#habitsView .habit-settings-main[data-id="${before[1]}"]`).click();
  await page.locator("#inspectorDeleteHabitButton").click();
  await page.locator("#toast.show.has-action").waitFor();
  assert.equal((await ids()).includes(before[1]), false);
  await page.locator("#toastAction").click();
  assert.deepEqual(await ids(), before);
  assert.deepEqual(errors, []);
}));

test("S5 + S6: every dialog, the day drawer, settings and backup open", { skip }, () => onAndroid(async (page, { errors }) => {
  const open = async (click, shown) => {
    await page.locator(click).first().click();
    await page.locator(shown).waitFor({ timeout: 5000 });
    await page.evaluate(() => {
      document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
      document.querySelector(".day-drawer.open #closeDrawer")?.click();
    });
  };
  await page.evaluate(() => LifeLedgerData.update(data => { data.logs["2026-01-02"] = { completed: [], note: "占位" }; }));
  await open('#todayView [data-mood="很好"]', "#moodReasonDialog[open]");
  // Its button is hidden in every edition (v202.css drops the focus page of the Today card): only the dialog is checked.
  await page.locator("#openFocusTimer").dispatchEvent("click");
  await page.locator("#focusDialog[open]").waitFor({ timeout: 5000 });
  await page.evaluate(() => document.querySelector("#focusDialog").close());
  await openTab(page, "timeline");
  await open("[data-feed-open]", "#dayDrawer.open");
  await openTab(page, "habits");
  await open("#addHabitButton", "#habitDialog[open]");
  await open("#habitReminderCard", "#reminderDialog[open]");
  await open(".ll-android-gear", "#settingsDialog[open]");
  assert.equal(await page.locator("#settingsNavTitle").count(), 0);
  await page.click(".ll-android-gear");
  await open("#settingsBackup", "#exportDialog[open] #exportSectionTitle");
  assert.deepEqual(errors, []);
}));

test("S17: at the bottom of each page the last control is above the tab bar", { skip }, () => onAndroid(async (page, { errors }) => {
  for (const tab of TABS) {
    await openTab(page, tab);
    await page.waitForTimeout(600);
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await page.waitForTimeout(300);
    const { lowest, bar, overflow } = await page.evaluate(() => ({
      lowest: Math.max(...[...document.querySelectorAll(".view.active :is(button, a[href], input, select, textarea, summary)")]
        .filter(node => node.getClientRects().length).map(node => node.getBoundingClientRect().bottom)),
      bar: document.querySelector(".ll-android-nav .kit-tabbar").getBoundingClientRect().top,
      overflow: document.documentElement.scrollWidth - innerWidth,
    }));
    assert.ok(lowest <= bar, `${tab}: ${lowest} under the bar at ${bar}`);
    assert.equal(overflow, 0, tab);
  }
  assert.deepEqual(errors, []);
}));

test("S17: what the old pages scroll to the top stays below the sticky bar", { skip }, () => onAndroid(async (page, { errors }) => {
  const below = async title => {
    await page.waitForTimeout(1200); // smooth scrolling
    const [top, bar] = await page.evaluate(selector => [document.querySelector(selector).getBoundingClientRect().top,
      document.querySelector(".ll-android-bar").getBoundingClientRect().bottom], title);
    assert.ok(top >= bar - 1, /* sub-pixel scroll positions */ `${title}: top ${top}, bar ends at ${bar}`);
  };
  await openTab(page, "timeline");
  await page.locator("#timelineView").getByText("日历", { exact: true }).click();
  await page.locator("#journalCalendarGrid button:not([disabled])", { hasText: /^1$/ }).first().click();
  await below("#timelineDetail :is(h2, h3)");
  await openTab(page, "habits");
  await page.locator("#habitsView .habit-settings-main").nth(1).click();
  await below("#habitEditorKicker");
  await openTab(page, "ledger");
  // The call ui/money-ui.js makes when it jumps to the list.
  await page.evaluate(() => document.querySelector("#moneyListCard").scrollIntoView({ block: "start" }));
  await below("#moneyListCard :is(h2, h3)");
  assert.deepEqual(errors, []);
}));

test("S17: 1280 wide: the Money page's sticky right column stays below the top bar", { skip }, () => onAndroid(async (page, { errors }) => {
  await openTab(page, "ledger");
  await page.locator(".money-dashboard-side").waitFor();
  // The column only sticks while its row is taller than the screen.
  await page.evaluate(() => { document.querySelector(".money-dashboard-main").style.minHeight = "3000px"; });
  await page.evaluate(() => scrollTo({ top: 900, behavior: "instant" }));
  await page.waitForTimeout(300);
  const { top, bar } = await page.evaluate(() => ({
    top: document.querySelector(".money-dashboard-side").getBoundingClientRect().top,
    bar: document.querySelector(".ll-android-bar").getBoundingClientRect().bottom,
  }));
  assert.ok(top >= bar - 1, `the column starts at ${top}, the bar ends at ${bar}`);
  assert.deepEqual(errors, []);
}, { width: 1280, height: 800 }));

const DIALOGS = ["settingsDialog", "exportDialog", "habitDialog", "moodReasonDialog", "calendarSettingsDialog", "dayPlanDialog", "tcLibrary"];

test("R15: old dialogs and floating buttons stay clear of the bars and fit above the keyboard", { skip }, () => onAndroid(async (page, { errors }) => {
  const set = values => page.evaluate(all => {
    for (const [name, value] of Object.entries(all)) document.documentElement.style.setProperty(name, value);
  }, values);
  // Portrait with a bottom bar, landscape with a side bar, and the page shortened by the keyboard.
  for (const [width, height, bottom, right] of [[412, 915, 48, 0], [915, 412, 0, 48], [412, 420, 0, 0]]) {
    await page.setViewportSize({ width, height });
    await set({ "--ll-safe-top": "52px", "--mobile-nav-safe-bottom": `${bottom}px`, "--ll-safe-right": `${right}px` });
    for (const id of DIALOGS) {
      const box = await page.evaluate(async id => {
        const dialog = document.getElementById(id);
        dialog.showModal();
        await Promise.all(dialog.getAnimations().map(animation => animation.finished));
        const rect = dialog.getBoundingClientRect();
        dialog.close();
        return { top: rect.top, bottom: rect.bottom, right: rect.right };
      }, id);
      assert.ok(box.top >= 52 && box.bottom <= height - bottom && box.right <= width - right, `${id} at ${width}x${height}: ${JSON.stringify(box)}`);
    }
    const covered = await page.evaluate(() => [".tc-edit-toggle", ".tc-bar", ".tc-onboard-hint", "#toast"].map(selector => {
      // The edit bar only exists in edit mode: stand in an element that takes the same rules.
      const node = document.querySelector(selector)
        ?? document.body.appendChild(Object.assign(document.createElement("div"), { className: selector.slice(1), textContent: "x".repeat(200) }));
      node.hidden = false;
      node.style.display = "flex";
      node.style.transition = "none";
      const { left, right } = node.getBoundingClientRect();
      node.style.display = "";
      return { selector, left, right };
    }));
    for (const piece of covered) assert.ok(piece.left >= 0 && piece.right <= width - right, `${width} wide: ${JSON.stringify(piece)}`);
  }
  assert.deepEqual(errors, []);
}));

test("R15: the day drawer stays clear of a status bar and a three-button bar", { skip }, () => onAndroid(async (page, { errors }) => {
  // What native.js sets for a 52px status bar and a 48px three-button bar, at the bottom or (landscape) on the right.
  const bars = values => page.evaluate(set => {
    for (const [name, value] of Object.entries(set)) document.documentElement.style.setProperty(name, value);
  }, values);
  await page.evaluate(() => LifeLedgerData.update(data => { data.logs["2026-01-02"] = { completed: [], note: "占位", mood: "很好" }; }));
  await openTab(page, "timeline");
  const closed = () => page.evaluate(() => document.querySelector("#dayDrawer").getBoundingClientRect().left - innerWidth);
  for (const [bottom, right] of [[48, 0], [0, 48]]) {
    await bars({ "--ll-safe-top": "52px", "--mobile-nav-safe-bottom": `${bottom}px`, "--ll-safe-right": `${right}px` });
    await page.waitForTimeout(600); // a closed drawer slides to its new place
    assert.ok(await closed() >= 0, `the closed drawer is off screen (${await closed()})`);
    await page.locator("[data-feed-open]").first().click();
    await page.locator("#dayDrawer.open").waitFor();
    await page.waitForTimeout(600); // slide in
    const box = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      return { close: rect("#closeDrawer"), done: rect("#dayDrawer > footer button"), width: innerWidth, height: innerHeight };
    });
    assert.ok(box.close.top >= 52, `the close button starts at ${box.close.top}`);
    assert.ok(box.done.bottom <= box.height - bottom, `the footer button ends at ${box.done.bottom} of ${box.height}`);
    assert.ok(box.done.right <= box.width - right && box.close.right <= box.width - right, "both left of the side bar");
    await page.locator("#closeDrawer").click();
    await page.waitForTimeout(600);
  }
  assert.deepEqual(errors, []);
}));
