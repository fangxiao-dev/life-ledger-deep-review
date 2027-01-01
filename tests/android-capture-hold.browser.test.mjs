// While a money entry is being saved the panel cannot be collapsed: a save that fails after it was closed, edited on the
// Money page meanwhile, reported a retry as saved when it was not.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { readDraft } from "./helpers/android-drafts.mjs";
import { skip, app, sheet, closed, plus, back, closePanel, amount, save } from "./helpers/capture-app.mjs";
import { mood, plusMood, note as moodNote, submit } from "./helpers/capture-mood.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

const status = page => page.locator(".ll-money-status[role=status]").filter({ hasText: "仍在保存" });
const entries = page => page.evaluate(() => (window.LifeLedgerData.read().ledger?.transactions || []).map(entry => entry.amountMinor));

// A save of 6 whose record write does not answer.
async function saving(page) {
  await plus(page);
  await page.keyboard.type("6");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(() => { window.__hold = true; });
  await save(page);
}
const answer = async page => {
  await page.evaluate(() => { window.__hold = false; });
  await closed(page);
  assert.deepEqual(await entries(page), [-600]);
};
const box = (page, selector) => page.locator(selector).boundingBox();

const WAYS = {
  "system Back": page => back(page),
  "a tap on the dimmed page": async page => {
    const top = (await box(page, ".ll-money-sheet")).y;
    assert.ok(top > 10, "there is page to tap above the panel");
    await page.mouse.click(200, top / 2);
  },
  "a swipe down": async page => {
    const grab = await box(page, ".ll-money-sheet .kit-grab"), { height } = await box(page, ".ll-money-sheet");
    await page.mouse.move(grab.x + 20, grab.y + 5);
    await page.mouse.down();
    await page.mouse.move(grab.x + 20, grab.y + height * 0.8, { steps: 8 });
    await page.mouse.up();
  },
  "the handle": page => page.locator(".ll-money-sheet .kit-handle").click(),
  "Escape": async page => {
    await page.locator(".ll-money-sheet [role=dialog]").focus();
    await page.keyboard.press("Escape");
  },
};

for (const [name, leave] of Object.entries(WAYS)) {
  test(`while saving, ${name} leaves the panel and says "still saving" at once`, { skip }, app(async page => {
    await saving(page);
    assert.equal(await status(page).count(), 0, "not yet a second");
    await leave(page);
    await status(page).waitFor({ timeout: 400 });
    await page.waitForTimeout(600); // past an exit animation
    assert.equal(await sheet(page).count(), 1);
    await answer(page);
  }));
}

for (const [name, tab] of [["another section", 0], ["the focus timer", 2]]) {
  test(`while saving, a tap on ${name} leads nowhere and says "still saving" at once`, { skip }, app(async page => {
    await saving(page);
    assert.equal(await status(page).count(), 0, "not yet a second");
    const at = await page.locator(".ll-money-sheet .ll-segmented-wide [role=tab]").nth(tab).boundingBox();
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await status(page).waitFor({ timeout: 400 });
    await page.waitForTimeout(600);
    assert.equal(await sheet(page).count(), 1);
    assert.equal(await page.locator(".ll-mood").count(), 0);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector("#focusDialog[open]"))), false);
    assert.equal(await page.locator(".ll-money-sheet .ll-segmented-wide").getAttribute("inert"), "");
    await answer(page);
  }));
}

test("while saving, five Backs in a row, at once or spaced out, never leave the app", { skip }, app(async page => {
  await saving(page);
  await page.waitForFunction(() => window.backListeners() === 1);
  const pressed = await page.evaluate(() => [1, 2, 3, 4, 5].map(() => window.pressBack()));
  for (let press = 0; press < 5; press++) {
    await page.waitForTimeout(450); // longer than the controller waits before it calls a layer stuck
    pressed.push(await page.evaluate(() => window.pressBack()));
  }
  assert.deepEqual(pressed, Array(10).fill("handled"));
  await page.waitForTimeout(600);
  assert.equal(await sheet(page).count(), 1);
  await answer(page);
  // No layer is left behind: the app lets go of Back, and an opening closes with one press as before.
  await page.waitForFunction(() => window.backListeners() === 0, null, { timeout: 5000 });
  await plus(page);
  await closePanel(page);
}));

test("a held save that then fails keeps the draft, lets the panel go, and the retry books one entry", { skip }, app(async page => {
  await saving(page);
  await back(page);
  await page.evaluate(() => { window.__hold = "abort"; setTimeout(() => { window.__hold = false; }, 200); });
  await page.locator(".ll-money-error").waitFor();
  assert.deepEqual(await entries(page), []);
  assert.equal((await readDraft(page)).values.expression, "6");
  await closePanel(page);
  await plus(page);
  assert.equal(await amount(page), "6");
  await save(page);
  await closed(page);
  assert.deepEqual(await entries(page), [-600]);
}));

for (const [name, outcome] of [["saved", false], ["not saved", "abort"]]) {
  test(`a write answered while the app is in the background still arrives: ${name}`, { skip }, app(async page => {
    await saving(page);
    const visibility = state => page.evaluate(value => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => value === "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
    await visibility("hidden");
    await page.evaluate(value => {
      window.__hold = value;
      if (value) setTimeout(() => { window.__hold = false; }, 200);
    }, outcome);
    await page.waitForTimeout(500);
    await visibility("visible");
    if (outcome) {
      await page.locator(".ll-money-error").waitFor();
      assert.deepEqual(await entries(page), []);
      await closePanel(page);
    } else {
      await closed(page);
      assert.deepEqual(await entries(page), [-600]);
    }
  }));
}

test("a mood entry being saved can still be closed", { skip }, mood(async page => {
  await plusMood(page);
  await moodNote(page).fill("条目");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(() => { window.__hold = true; });
  await submit(page).click();
  await page.getByText("仍在保存").waitFor();
  await closePanel(page);
  await page.evaluate(() => { window.__hold = false; });
}));
