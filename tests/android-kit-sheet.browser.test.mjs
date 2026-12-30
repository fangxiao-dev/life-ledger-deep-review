// The bottom sheet and the confirm dialog: drag, focus, staying in place, scrolling, and icon contrast.
import assert from "node:assert/strict";
import test from "node:test";
import { browser, drag, open, openSheet, settle, sheetOf, skip, url } from "./preview/harness.mjs";
import { text } from "./preview/text.js";

test("the sheet drags closed, springs back, keeps focus inside and returns it", { skip }, async () => {
  const { page, problems } = await open({ hasTouch: true });
  const trigger = page.getByRole("button", { name: text.zh.openSheet });
  const returned = () => trigger.evaluate(node => node === document.activeElement);
  const gone = () => sheetOf(page).waitFor({ state: "detached" });
  await openSheet(page);
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press(i < 20 ? "Tab" : "Shift+Tab");
    assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest("[role=dialog]"))), `tab ${i}`);
  }
  const { moved, height } = await drag(page, 0.5);
  assert.ok(Math.abs(moved - height / 2) < 2, `follows the finger: ${moved} of ${height}`);
  await settle(page);
  assert.equal(await sheetOf(page).evaluate(node => getComputedStyle(node).transform), "none", "springs back");
  // After a drag the handle still works from the keyboard.
  await page.locator(".kit-handle").focus();
  await page.keyboard.press("Enter");
  await gone();
  assert.ok(await returned(), "focus after keyboard close");

  await openSheet(page);
  await drag(page, 0.7);
  await gone();
  assert.ok(await returned(), "focus after drag close");

  // A real touch drag: the browser must not take the gesture over as a scroll.
  await openSheet(page);
  const box = await page.locator(".kit-handle").boundingBox();
  const session = await page.context().newCDPSession(page);
  const touch = (type, y) => session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: box.x + 24, y }] });
  await touch("touchStart", box.y + 24);
  for (let step = 1; step <= 10; step += 1) await touch("touchMove", box.y + 24 + step * 45);
  await touch("touchEnd");
  await gone();
  assert.ok(await returned(), "focus after touch drag");
  assert.deepEqual(problems, []);
  await page.close();
});

const atRest = async (page, where) => {
  await page.waitForFunction(() => {
    const sheet = document.querySelector("[data-kit=sheet]");
    return sheet && !sheet.getAnimations().length && !sheet.style.transform && getComputedStyle(sheet).transform === "none";
  }, null, { timeout: 5000 }).catch(() => {});
  assert.deepEqual(await sheetOf(page).evaluate(node => [node.style.transform, getComputedStyle(node).transform,
    // The bottom padding hangs below the screen.
    Math.round(node.getBoundingClientRect().bottom - parseFloat(getComputedStyle(node).paddingBottom) - innerHeight)]),
  ["", "none", 0], where);
};

for (const answer of ["decline", "reopen"]) {
  test(`a dragged sheet ends in place when the caller answers the close with "${answer}"`, { skip }, async () => {
    const { page, problems } = await open();
    await openSheet(page);
    await page.evaluate(value => { window.__preview.onSheetClose = value; }, answer);
    await drag(page, 0.7);
    // Reopening happens 80ms into the 240ms exit; give both time to run.
    await page.waitForTimeout(400);
    await atRest(page, answer);
    assert.deepEqual(problems, []);
    await page.close();
  });
}

test("no gap under the sheet while it opens, and a long dialog scrolls inside the screen", { skip }, async () => {
  const { page } = await open();
  await page.getByRole("button", { name: text.zh.openSheet }).click();
  const gap = await page.evaluate(() => new Promise(done => {
    let worst = -Infinity;
    const start = performance.now();
    const sample = () => {
      const sheet = document.querySelector("[data-kit=sheet]");
      if (sheet) worst = Math.max(worst, innerHeight - sheet.getBoundingClientRect().bottom);
      if (performance.now() - start < 700) requestAnimationFrame(sample);
      else done(worst);
    };
    sample();
  }));
  assert.ok(gap <= 0, `gap ${gap}px`);
  await page.keyboard.press("Escape");
  await sheetOf(page).waitFor({ state: "detached" });
  await page.setViewportSize({ width: 360, height: 240 });
  await page.getByRole("button", { name: text.zh.openConfirm }).click();
  await page.getByRole("alertdialog").waitFor();
  await page.locator(".kit-confirm-text").evaluate(node => { node.textContent = node.textContent.repeat(60); });
  const box = await page.locator("[data-kit=confirm]").boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 240, JSON.stringify(box));
  await page.locator("[data-kit=ok]").click();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  await page.close();
});

test("the + and confirm-key icons keep at least 3:1 against their buttons in both themes", { skip }, async () => {
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage();
    await page.goto(`${url}?theme=${theme}`);
    await page.locator("[data-kit=tabbar]").waitFor();
    const ratios = await page.evaluate(() => [".kit-add", ".kit-key-confirm"].map(selector => {
      const button = document.querySelector(selector);
      const light = color => color.match(/[\d.]+/g).slice(0, 3).map(part => part / 255)
        .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      // A gradient background is checked at every stop; the worst one counts.
      const style = getComputedStyle(button);
      const icon = light(getComputedStyle(button.querySelector("svg")).color);
      const backgrounds = style.backgroundImage.match(/rgba?\([^)]*\)/g) ?? [style.backgroundColor];
      return Math.min(...backgrounds.map(light).map(back => (Math.max(back, icon) + 0.05) / (Math.min(back, icon) + 0.05)));
    }));
    assert.ok(ratios.every(ratio => ratio >= 3), `${theme}: ${ratios.map(ratio => ratio.toFixed(2))}`);
    await page.close();
  }
});

test("opening the sheet darkens what is behind it in both themes", { skip }, async () => {
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
    await page.goto(`${url}?theme=${theme}`);
    const trigger = page.getByRole("button", { name: text.zh.openSheet });
    await trigger.scrollIntoViewIfNeeded();
    // Mean luminance of the strip the sheet never reaches.
    const brightness = async () => {
      const png = await page.screenshot({ clip: { x: 0, y: 0, width: 412, height: 60 }, animations: "disabled" });
      return page.evaluate(async data => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, image.width, image.height).data;
        let sum = 0;
        for (let i = 0; i < pixels.length; i += 4) sum += 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
        return sum / (pixels.length / 4);
      }, png.toString("base64"));
    };
    const before = await brightness();
    await openSheet(page);
    const after = await brightness();
    assert.ok(after < before, `${theme}: ${before.toFixed(1)} -> ${after.toFixed(1)}`);
    await page.close();
  }
});
