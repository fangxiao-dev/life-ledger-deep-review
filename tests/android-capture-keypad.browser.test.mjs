// The calculator keys type as the finger goes down (ui/kit/Key.jsx): with real touches, several fingers at once, and
// without any touch (keyboard, screen reader). The save key still waits for the release.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid } from "./helpers/android-page.mjs";
import { fingers, lateClicks, readerClick, touches } from "./helpers/late-click.mjs";

const skip = !hasPlaywright;
before(async () => { if (!skip) await assertAndroidDistFresh(); });

const sheet = page => page.locator(".ll-money-sheet");
const settled = page => page.waitForTimeout(600); // a sheet still sliding in is not where its keys will be
const open = async page => { await page.locator(".ll-android-nav .kit-add").click(); await sheet(page).waitFor(); await settled(page); };
const pause = page => page.waitForTimeout(250); // past the library's 80 ms click of its own
const shows = async (page, digits) => { await pause(page); assert.equal(await page.locator(".ll-money-number").textContent(), digits); };
const entries = page => page.evaluate(() => (window.LifeLedgerData.read().ledger?.transactions || []).map(entry => entry.amountMinor));
const keyOf = page => digit => page.locator(`.ll-money-sheet [data-money-key="${digit}"]`);
const INIT = `(${nativeBridge})(); (${lateClicks})();`;
// run(page, hand, at, key): at(digit, finger) is the middle of that key for that finger.
const keys = (run, options = {}) => () => onAndroid(async page => {
  await open(page);
  const hand = await touches(page);
  const key = keyOf(page);
  await run(page, hand, (digit, finger) => hand.centre(key(digit), finger), key);
}, { init: INIT, ...options });

for (const together of [20, 40, 80]) {
  for (const first of ["first", "second"]) {
    for (const slow of [false, true]) {
      test(`two thumbs ${together} ms together, the ${first} lifts first${slow ? ", the other slowly" : ""}: both digits, as pressed`, { skip }, keys(async (page, hand, at) => {
        const [four, five] = [await at("4", 0), await at("5", 1)];
        await hand.down(four);
        await page.waitForTimeout(40);
        await hand.down(four, five);
        await page.waitForTimeout(together);
        await hand.up(first === "first" ? four : five);
        await page.waitForTimeout(slow ? 250 : 30);
        await hand.up();
        await shows(page, "45");
      }));
    }
  }
}

test("two fingers down in the very same instant: both digits", { skip }, keys(async (page, hand, at) => {
  const [four, five] = [await at("4", 0), await at("5", 1)];
  await hand.down(four, five);
  await hand.up();
  await shows(page, "45");
}));

test("three keys rolled, each down before the last is up: all three", { skip }, keys(async (page, hand, at) => {
  const [four, five, six] = [await at("4", 0), await at("5", 1), await at("6", 2)];
  await hand.down(four);
  await page.waitForTimeout(30);
  await hand.down(four, five);
  await page.waitForTimeout(30);
  await hand.up(four);
  await page.waitForTimeout(20);
  await hand.down(five, six);
  await page.waitForTimeout(30);
  await hand.up(five);
  await page.waitForTimeout(30);
  await hand.up();
  await shows(page, "456");
}));

// The same key again, as fast as a thumb can: the browser's click prompt, or as late as on Android 9.
for (const gap of [60, 100, 200]) {
  test(`one key twice, ${gap} ms apart: two digits, and backspace twice takes two`, { skip }, keys(async (page, hand, at, key) => {
    const twice = async digit => {
      const point = await at(digit, 0);
      for (let i = 0; i < 2; i += 1) {
        await hand.down(point);
        await hand.up();
        await page.waitForTimeout(gap);
      }
    };
    await twice("4");
    await shows(page, "44");
    await key("7").tap();
    await shows(page, "447");
    await twice("back");
    await shows(page, "4");
  }));

  test(`one key twice, ${gap} ms apart, both system clicks late (Android 9): two digits`, { skip }, keys(async (page, hand, at, key) => {
    const finger = await fingers(page);
    const clicks = [];
    for (let i = 0; i < 2; i += 1) {
      clicks.push(await finger.tap(key("4")));
      await page.waitForTimeout(gap);
    }
    await pause(page);
    for (const click of clicks) await click();
    await shows(page, "44");
  }));
}

// The browser still clicks a tap that drifts a few pixels over the edge (it goes by where the finger came down).
test("a tap at the edge of a key that drifts off it, its system click late: one digit", { skip }, keys(async (page, hand, at, key) => {
  const box = await key("4").boundingBox();
  const inside = { x: box.x + box.width - 2, y: box.y + box.height / 2 };
  const finger = await fingers(page);
  const lift = await finger.press({ boundingBox: async () => ({ ...inside, width: 0, height: 0 }) });
  const click = await lift({ x: inside.x + 5, y: inside.y });
  await pause(page);
  await click();
  await shows(page, "4");
}));

test("a key types as the finger goes down, and only once however the finger wanders", { skip }, keys(async (page, hand, at) => {
  const [four, five] = [await at("4", 0), await at("5", 0)];
  await hand.down(four);
  await shows(page, "4");
  for (const point of [five, four, five, four]) await hand.move(point);
  await hand.move(five);
  await hand.up();
  await shows(page, "4");
}));

test("the save key waits for the release, and a finger that slides off takes it back", { skip }, keys(async (page, hand, at) => {
  const four = await at("4", 0);
  await hand.down(four);
  await hand.up();
  const save = await hand.centre(page.locator("[data-money-save]"), 0);
  await hand.down(save);
  await page.waitForTimeout(400);
  assert.deepEqual(await entries(page), [], "held, not yet released");
  await hand.move(four);
  await hand.up();
  await shows(page, "4");
  assert.deepEqual(await entries(page), [], "slid off");
  await hand.down(save);
  await hand.up();
  await sheet(page).waitFor({ state: "detached" });
  assert.deepEqual(await entries(page), [-400]);
}));

// Without a touch: a physical keyboard on a focused key, its digits typed directly, and a screen reader, also right
// after a finger was on another key. Each once, on every kind of control.
test("a keyboard: Space and Enter on a key, typed digits, a category, save and the bottom bar", { skip }, keys(async (page, hand, at, key) => {
  await key("4").focus();
  await page.keyboard.press("Enter");
  await shows(page, "4");
  await key("5").focus();
  await page.keyboard.press("Space");
  await shows(page, "45");
  await page.keyboard.down("Space"); // held: the repeats type nothing more
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await shows(page, "455");
  await page.locator(".ll-money-sheet [role=dialog], [role=dialog]:has(.ll-money)").first().focus();
  await page.keyboard.type("6");
  await shows(page, "4556");
  const chip = page.locator(".ll-money-chips .kit-pill").first();
  await chip.focus();
  await page.keyboard.press("Enter");
  assert.equal(await chip.getAttribute("aria-pressed"), "true");
  await page.locator("[data-money-save]").focus();
  await page.keyboard.press("Enter");
  await sheet(page).waitFor({ state: "detached" });
  assert.deepEqual(await entries(page), [-455600]);
  await page.locator(".ll-android-nav .kit-add").focus();
  await page.keyboard.press("Enter");
  await sheet(page).waitFor();
}));

test("a screen reader: a key, also straight after a touch on another, a category, save and the bottom bar", { skip }, keys(async (page, hand, at, key) => {
  await readerClick(page, key("4"));
  await shows(page, "4");
  await key("7").tap();
  await readerClick(page, key("5"));
  await shows(page, "475");
  const chip = page.locator(".ll-money-chips .kit-pill").first();
  await chip.tap();
  const other = page.locator(".ll-money-chips .kit-pill").nth(1);
  await readerClick(page, other);
  await pause(page);
  assert.equal(await other.getAttribute("aria-pressed"), "true");
  await readerClick(page, page.locator("[data-money-save]"));
  await sheet(page).waitFor({ state: "detached" });
  assert.deepEqual(await entries(page), [-47500]);
  await readerClick(page, page.locator(".ll-android-nav .kit-add"));
  await sheet(page).waitFor();
}));

// TalkBack's activation on Android, the whole sequence as it arrives: a simulated press and release (a 1x1 "mouse"
// with no pressure) and then the click (buttons 1; its count differs between listeners), with one timeStamp for all
// or not. Exactly one activation each. A turn of the page between the events, as when the browser sends them: two
// keystrokes within one task would hide each other.
const talkBack = (page, selector, oneStamp) => page.evaluate(async ([selector, oneStamp]) => {
  const node = document.querySelector(selector), box = node.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: box.left + 1, clientY: box.top + 1 };
  const press = { ...at, pointerId: 7, pointerType: "mouse", width: 1, height: 1, pressure: 0, detail: 0, isPrimary: true };
  const events = [
    new PointerEvent("pointerdown", { ...press, buttons: 1 }), new MouseEvent("mousedown", { ...at, buttons: 1 }),
    new PointerEvent("pointerup", press), new MouseEvent("mouseup", at), new PointerEvent("click", { ...press, buttons: 1, detail: 1 }),
  ];
  const stamp = performance.now();
  events.forEach((event, i) => Object.defineProperty(event, "timeStamp", { value: oneStamp ? stamp : stamp + i }));
  for (const event of events) {
    node.dispatchEvent(event);
    await new Promise(done => setTimeout(done));
  }
}, [selector, oneStamp]);
const ANDROID_UA = `Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile" });`;

for (const oneStamp of [true, false]) {
  test(`TalkBack's full event sequence, ${oneStamp ? "one timeStamp" : "differing timeStamps"}: each activation once`, { skip }, () => onAndroid(async page => {
    const say = async selector => { await talkBack(page, selector, oneStamp); await pause(page); };
    await say(".ll-android-nav .kit-add");
    await sheet(page).waitFor();
    await settled(page);
    for (const digit of ["4", "5", "5", "back"]) await say(`.ll-money-sheet [data-money-key="${digit}"]`);
    await shows(page, "45");
    const chip = page.locator(".ll-money-chips .kit-pill").first();
    await say(".ll-money-chips .kit-pill");
    assert.equal(await chip.getAttribute("aria-pressed"), "true");
    await say("[data-money-save]");
    await sheet(page).waitFor({ state: "detached" });
    assert.deepEqual(await entries(page), [-4500]);
  }, { init: `${ANDROID_UA} (${nativeBridge})();` }));
}

test("a finger already down where a key appears types nothing", { skip }, () => onAndroid(async page => {
  await open(page);
  const hand = await touches(page);
  const five = await hand.centre(keyOf(page)("5"), 0);
  await page.evaluate(() => window.pressBack());
  await sheet(page).waitFor({ state: "detached" });
  await hand.down(five);
  await page.evaluate(() => document.querySelector(".ll-android-nav .kit-add").click());
  await sheet(page).waitFor();
  await settled(page);
  await hand.move({ ...five, x: five.x + 4 });
  await hand.up();
  await shows(page, "0");
}, { init: INIT }));

test("a key touched while the panel is leaving types nothing", { skip }, keys(async (page, hand, at) => {
  const five = await at("5", 0);
  await page.evaluate(() => window.pressBack());
  await page.waitForTimeout(40);
  await hand.down(five);
  await hand.up();
  await sheet(page).waitFor({ state: "detached" });
  await open(page);
  await shows(page, "0");
}));

// A swipe that begins on a key has typed it (as on the system keyboard) and moves nothing: only the handle drags the
// sheet, and nothing around the keys can scroll.
for (const [width, height] of [[412, 915], [360, 640], [915, 412]]) {
  test(`nothing around the keys scrolls, and a swipe over them does not move the sheet (${width}x${height})`, { skip }, keys(async (page, hand, at, key) => {
    const scrolling = await key("8").evaluate(node => {
      const found = [];
      for (let at = node; at && at !== document.body; at = at.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) found.push(at.className);
      }
      return found;
    });
    assert.deepEqual(scrolling, []);
    const top = () => sheet(page).evaluate(node => Math.round(node.getBoundingClientRect().top));
    const before = await top();
    const eight = await at("8", 0);
    await hand.down(eight);
    for (let step = 1; step <= 6; step += 1) await hand.move({ ...eight, y: eight.y + step * 30 });
    assert.equal(await top(), before);
    await hand.up();
    await shows(page, "8");
    assert.equal(await sheet(page).count(), 1);
  }, { width, height }));
}
