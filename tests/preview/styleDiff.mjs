// Computed styles of every kit element in every state, with and without the app's global stylesheets.
import { fontsLoaded } from "../helpers/fonts.mjs";

const PROPS = [
  "width", "height", "display", "position", "top", "opacity", "transform", "filter", "gap",
  "border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius",
  "background-color", "background-image", "box-shadow", "color",
  "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "text-transform", "font-variant-numeric",
  "margin-top", "margin-right", "margin-bottom", "margin-left",
  "padding-top", "padding-right", "padding-bottom", "padding-left",
  "outline-style", "outline-width", "outline-color", "outline-offset",
  ...["top", "right", "bottom", "left"].flatMap(side => ["width", "style", "color"].map(part => `border-${side}-${part}`)),
];
const ROOTS = "[data-kit], .kit-scrim, .kit-handle, .kit-action";

// An overlay can be in the DOM before its entrance has begun, when there is no animation yet to wait for: wait until
// it has arrived (opaque up to the root, panel at rest) and nothing is still running. Times out if it never does.
const settle = page => page.waitForFunction(() => [...document.querySelectorAll(".kit-scrim, .kit-sheet, .kit-confirm")].every(node => {
  for (let element = node; element; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (style.opacity !== "1" || (element !== document.body && style.transform !== "none")) return false;
  }
  return true;
}) && document.getAnimations().every(animation => animation.playState === "finished"), null, { timeout: 10000 });

// One entry per element: "<state> <root index>/<descendant index> <class>" -> computed values.
async function read(page, state, locator) {
  await settle(page);
  const rows = await (locator || page.locator("body")).evaluate((node, { props, roots, whole }) => {
    const found = whole ? [...document.querySelectorAll(roots)] : [node];
    // React Aria's 1px screen-reader dismiss button is not a kit look.
    return found.flatMap((root, i) => [root, ...root.querySelectorAll("*")].filter(element => !element.closest('[style*="width: 1px"]')).map((element, j) => {
      const style = getComputedStyle(element);
      return [`${i}/${j} ${element.tagName.toLowerCase()}.${element.getAttribute("class") || ""}`, props.map(prop => style.getPropertyValue(prop))];
    }));
  }, { props: PROPS, roots: ROOTS, whole: !locator });
  return rows.map(([key, values]) => [`${state} ${key}`, values]);
}

export async function walk(page, t) {
  await fontsLoaded(page); // both sides of every comparison go through here
  const rows = [...await read(page, "default")];
  const buttons = async (scope, name) => {
    const all = page.locator(`${scope} button[data-kit], ${scope} button.kit-handle, ${scope} button.kit-action`);
    for (let i = 0; i < await all.count(); i += 1) {
      const button = all.nth(i);
      if (await button.isDisabled()) continue;
      await button.scrollIntoViewIfNeeded();
      await button.hover();
      rows.push(...await read(page, `${name} hover ${i}`, button));
      await page.mouse.down();
      rows.push(...await read(page, `${name} pressed ${i}`, button));
      await page.mouse.move(0, 0);
      await page.mouse.up();
      // A key press first, so the programmatic focus counts as keyboard focus (focus-visible).
      await page.keyboard.press("Tab");
      await button.focus();
      // The focus stays: blurred to <body>, a dialog would not receive the Escape that closes it.
      rows.push(...await read(page, `${name} focus ${i}`, button));
    }
  };
  await buttons("main", "page");
  for (const [trigger, role] of [[t.openSheet, "dialog"], [t.openConfirm, "alertdialog"]]) {
    await page.getByRole("button", { name: trigger }).click();
    await page.getByRole(role).waitFor();
    await page.mouse.move(0, 0);
    rows.push(...await read(page, role));
    await buttons(`[role=${role}]`, role);
    await page.keyboard.press("Escape");
    await page.getByRole(role).waitFor({ state: "detached" });
  }
  return rows;
}

// before and after: what walk() returned, as Maps.
export function compare(before, after) {
  const diffs = [];
  for (const [key, values] of before) {
    const other = after.get(key);
    if (!other) diffs.push(`${key}: missing under app styles`);
    else values.forEach((value, i) => { if (value !== other[i]) diffs.push(`${key}: ${PROPS[i]} ${value} -> ${other[i]}`); });
  }
  return { compared: before.size, extra: [...after.keys()].filter(key => !before.has(key)).length, diffs };
}

export async function styleDiff(browser, url, t, { lang, width, theme, ...context }) {
  const results = [];
  const sheets = [];
  // The two modes are independent pages: walking them side by side halves the time.
  await Promise.all(["", "&styles=app"].map(async (styles, mode) => {
    const page = await browser.newPage({ viewport: { width, height: 915 }, ...context });
    await page.goto(`${url}?lang=${lang}&theme=${theme}${styles}`);
    await page.locator("[data-kit=tabbar]").waitFor();
    // Guards against a vacuous comparison: how many stylesheets actually hold rules.
    sheets[mode] = await page.evaluate(() => [...document.styleSheets].filter(sheet => sheet.cssRules.length).length);
    results[mode] = new Map(await walk(page, t));
    await page.close();
  }));
  return { sheets, ...compare(...results) };
}
