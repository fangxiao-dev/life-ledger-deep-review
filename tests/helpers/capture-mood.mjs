// Shared by the android-capture-mood and -mood-date browser tests: a record of two habits on a fixed day (2026-11-25)
// and the steps on the mood and habits section.
import { app, opened, reload } from "./capture-app.mjs";

export const TODAY = "2026-11-25";
export const BEFORE = "2026-11-24";

const habit = (id, name) => ({ id, name, icon: "book", color: "amber", active: true,
  versions: [{ effectiveDate: "2026-01-01", frequency: "daily", trackingMode: "check", target: 1, unit: "", countsTowardDaily: true }] });

export const day = (fields = {}) => ({ completed: [], mood: "", moodReason: "", note: "", ...fields });

// Replaces days as the pages do, and waits for the disk.
export const write = (page, logs) => page.evaluate(async value => {
  window.LifeLedgerData.update(data => { Object.assign(data.logs, value); });
  await window.LifeLedgerStateStore.flush();
}, logs);

export const record = (page, date = TODAY) => page.evaluate(key => window.LifeLedgerData.read().logs[key] || null, date);

export async function give(page, logs = {}) {
  await page.evaluate(async habits => {
    window.LifeLedgerData.update(data => { data.habits = habits; data.logs = {}; });
    await window.LifeLedgerStateStore.flush();
  }, [habit("h1", "Habit 1"), habit("h2", "Habit 2")]);
  await write(page, logs);
}

export const mood = (run, { logs, ...options } = {}) => app(async (page, extra) => {
  await give(page, logs);
  await run(page, extra);
}, options);

export async function plusMood(page) {
  await page.locator(".ll-android-nav .kit-add").click();
  await page.locator(".ll-mood").waitFor();
  await opened(page);
}

export const restart = async page => { await reload(page); await plusMood(page); };

export const card = (page, tone) => page.locator(`.ll-mood-card[data-tone="${tone}"]`);
export const habitButton = (page, name) => page.locator(".ll-habit").filter({ hasText: name });
export const note = page => page.locator(".ll-mood-note textarea");
export const submit = page => page.locator(".ll-mood-submit");
export const dialog = page => page.locator("[data-kit=confirm]");
export const swapped = page => page.locator(".ll-mood-swapped[role=status]");

export async function reason(page, text) {
  await page.locator(".ll-mood-reason").click();
  await page.locator(".ll-mood-field").fill(text);
  await page.locator(".ll-mood-sub .ll-mood-primary").click();
  await page.locator(".ll-mood-sub").waitFor({ state: "detached" });
}

export async function pickDate(page, date) {
  await page.locator(".ll-mood-head button").click();
  await page.locator(`.ll-picker-sheet [data-date="${date}"]`).click();
  await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
}

// What the section shows: the picked mood's tone, the ticked habits, the note.
export const shown = page => page.evaluate(() => [
  document.querySelector(".ll-mood-card[data-selected]")?.dataset.tone || "",
  [...document.querySelectorAll(".ll-habit[data-selected] .ll-habit-name")].map(node => node.textContent),
  document.querySelector(".ll-mood-note textarea").value,
]);
