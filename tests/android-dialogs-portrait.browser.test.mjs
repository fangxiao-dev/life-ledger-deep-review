// R15 in portrait, with a bottom bar and with the keyboard up; and the floating pieces beside a side bar.
import test from "node:test";
import assert from "node:assert/strict";
import { onAndroid } from "./helpers/android-page.mjs";
import { everyControlReachable, skip } from "./helpers/android-dialogs.mjs";

everyControlReachable([[412, 915, 48, 0], [412, 578, 0, 0]]);

test("R15: floating buttons and the toast keep clear of a side bar, and the toast its width", { skip }, () => onAndroid(async page => {
  await page.setViewportSize({ width: 915, height: 412 });
  await page.evaluate(() => document.documentElement.style.setProperty("--ll-safe-right", "48px"));
  const pieces = await page.evaluate(() => [".tc-edit-toggle", ".tc-bar", ".tc-onboard-hint", "#toast"].map(selector => {
    // The edit bar only exists in edit mode: stand in an element that takes the same rules.
    const node = document.querySelector(selector)
      ?? document.body.appendChild(Object.assign(document.createElement("div"), { className: selector.slice(1) }));
    node.textContent = "x ".repeat(400);
    node.hidden = false;
    node.style.display = "flex";
    node.style.transition = "none";
    const { left, right, width } = node.getBoundingClientRect();
    return { selector, left, right, width };
  }));
  for (const piece of pieces) assert.ok(piece.left >= 0 && piece.right <= 915 - 48, JSON.stringify(piece));
  assert.ok(pieces.at(-1).width <= 520, `toast ${pieces.at(-1).width}`);
}));

test("R15: without a side bar the old dialogs are as wide as before", { skip }, () => onAndroid(async page => {
  // The browser's own cap for a modal dialog on a 412 wide screen: what the build before the insets measured.
  const widths = await page.evaluate(() => ["exportDialog", "focusDialog", "dayPlanDialog"].map(id => {
    const dialog = document.getElementById(id);
    dialog.showModal();
    const width = dialog.offsetWidth;
    dialog.close();
    return width;
  }));
  assert.deepEqual(widths, [374, 374, 374]);
}));
