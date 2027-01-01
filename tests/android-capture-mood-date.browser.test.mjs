// Changing the date in the mood and habits section (TKT-31), and how the section reads in the other languages, themes
// and widths. The rules case by case: android-mood-rules.test.mjs.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { skip, closed, closePanel } from "./helpers/capture-app.mjs";
import { TODAY, BEFORE, day, write, record, mood, plusMood, restart, card, habitButton, note, submit, dialog, swapped, reason, pickDate, shown } from "./helpers/capture-mood.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

const THERE = { [BEFORE]: day({ mood: "低落", completed: ["h2"] }) };

test("another date shows that day's mood and ticks and says so; going back does not bring them again", { skip }, mood(async page => {
  await plusMood(page);
  await card(page, "good").click();
  await habitButton(page, "Habit 1").click();
  assert.equal(await swapped(page).textContent(), "");
  assert.match(await note(page).getAttribute("placeholder"), /^今天发生了什么/);
  await pickDate(page, BEFORE);
  assert.match(await note(page).getAttribute("placeholder"), /^那天发生了什么/);
  await page.locator(".ll-mood-reason").click();
  assert.match(await page.locator(".ll-mood-sub").textContent(), /为什么那天感觉低落？/);
  await page.locator(".ll-mood-sub .ll-mood-primary").click();
  await page.locator(".ll-mood-sub").waitFor({ state: "detached" });
  assert.deepEqual(await shown(page), ["low", ["Habit 2"], ""]);
  assert.equal(await swapped(page).textContent(), "心情和打卡已换成 11月24日 的");
  assert.match(await page.locator(".ll-mood").textContent(), /当天已完成 1 \/ 2/);
  assert.equal(await submit(page).isDisabled(), true, "a picked date alone writes nothing");
  await write(page, { [TODAY]: day({ mood: "平静", completed: ["h2"] }) });
  await note(page).fill("条目");
  assert.equal(await swapped(page).textContent(), "", "gone with the next change");
  await pickDate(page, TODAY);
  assert.deepEqual(await shown(page), ["calm", ["Habit 2"], "条目"]);
  assert.equal(await swapped(page).textContent(), "", "nothing was tapped on that day");
  await submit(page).click();
  await closed(page);
  assert.deepEqual(await record(page), day({ mood: "平静", completed: ["h2"], note: "条目" }));
  assert.deepEqual(await record(page, BEFORE), THERE[BEFORE]);
}, { logs: THERE }));

test("a draft of another day is marked; “use today” swaps the taps and the notice does not outlive the panel", { skip }, mood(async page => {
  await plusMood(page);
  await pickDate(page, BEFORE);
  await card(page, "good").click();
  await note(page).fill("条目");
  await closePanel(page);
  await restart(page);
  assert.match(await page.locator(".ll-mood-draft").textContent(), /这是 11月24日 的草稿/);
  await page.getByRole("button", { name: "改为今天" }).click();
  assert.equal(await swapped(page).textContent(), "心情和打卡已换成今天的");
  assert.deepEqual(await shown(page), ["", [], "条目"]);
  await closePanel(page);
  await plusMood(page);
  assert.equal(await swapped(page).textContent(), "");
}, { logs: THERE }));

test("words and the reason go along; over a text of that day they are asked about first", { skip }, mood(async page => {
  await plusMood(page);
  await note(page).fill("我的");
  await card(page, "good").click();
  await reason(page, "原因");
  await pickDate(page, BEFORE);
  await submit(page).click();
  assert.match(await dialog(page).textContent(), /那天的/);
  await dialog(page).locator("[data-kit=cancel]").click();
  await dialog(page).waitFor({ state: "detached" });
  assert.equal((await record(page, BEFORE)).note, "那天的");
  await submit(page).click();
  await dialog(page).locator("[data-kit=ok]").click();
  await closed(page);
  assert.deepEqual(await record(page, BEFORE), day({ note: "我的", moodReason: "原因" }));
  assert.equal(await record(page), null);
}, { logs: { [BEFORE]: day({ note: "那天的" }) } }));

const TEXTS = {
  en: { swapped: "Mood and habits are now those of Nov 24", submit: "Save entry", conflict: /This day already has text/ },
  de: { swapped: "Stimmung und Gewohnheiten sind jetzt die vom 24. Nov.", submit: "Eintrag speichern", conflict: /Dieser Tag hat schon Text/ },
};
for (const [lang, says] of Object.entries(TEXTS)) {
  test(`the section reads in ${lang}`, { skip }, mood(async page => {
    await plusMood(page);
    await card(page, "good").click();
    await pickDate(page, BEFORE);
    assert.equal(await swapped(page).textContent(), says.swapped);
    assert.equal(await submit(page).textContent(), says.submit);
    await note(page).fill("mine");
    await write(page, { [BEFORE]: day({ note: "theirs" }) });
    await submit(page).click();
    assert.match(await dialog(page).textContent(), says.conflict);
  }, { lang }));
}

for (const theme of ["light", "dark"]) {
  test(`nothing runs off sideways at 360 wide (${theme})`, { skip }, mood(async page => {
    await plusMood(page);
    await pickDate(page, BEFORE);
    await note(page).fill("条目 ".repeat(40));
    const wide = await page.evaluate(() => [".ll-money-sheet .kit-sheet-body", ".ll-mood-scroll"].map(selector => {
      const node = document.querySelector(selector);
      return node.scrollWidth - node.clientWidth;
    }));
    assert.deepEqual(wide, [0, 0]);
  }, { width: 360, height: 800, theme }));
}

test("today set back behind a draft: its day is shown, “use today” is offered and the calendar picks a day up to today", { skip }, mood(async page => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await plusMood(page);
  await card(page, "good").click();
  await closePanel(page);
  await page.clock.setFixedTime(new Date("2026-11-23T12:00:00"));
  await plusMood(page);
  assert.match(await page.locator(".ll-mood-draft").textContent(), /这是 11月25日 的草稿/);
  assert.equal(await page.getByRole("button", { name: "改为今天" }).count(), 1);
  await pickDate(page, "2026-11-23");
  assert.equal(await page.locator(".ll-mood-draft button").count(), 0);
  assert.deepEqual(errors, []);
}));
