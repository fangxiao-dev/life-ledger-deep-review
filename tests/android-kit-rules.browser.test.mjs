// R19: the preview's isolation. R20: names, touch targets and focus.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { open, openSheet, root, server, settle, sheetOf, skip, hasFocus } from "./preview/harness.mjs";
import { buildUI } from "../scripts/build-ui.mjs";
import { text } from "./preview/text.js";

for (const lang of ["zh", "en", "de"]) {
  test(`R20: names, 48px targets and focus (${lang})`, { skip }, async () => {
    const t = text[lang];
    const { page, problems } = await open({ lang, width: 360 });
    const check = async where => {
      await settle(page);
      const found = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll("button")]
          .filter(node => node.getBoundingClientRect().width > 0 && !node.closest('[style*="width: 1px"]'));
        return {
          count: buttons.length,
          unnamed: buttons.filter(node => !(node.getAttribute("aria-label") ?? node.textContent).trim()).map(node => node.className),
          small: buttons.filter(node => node.getBoundingClientRect().width < 48 || node.getBoundingClientRect().height < 48).map(node => node.className),
        };
      });
      assert.ok(found.count > 1, where);
      assert.deepEqual([found.unnamed, found.small], [[], []], where);
    };
    await check("page");
    await openSheet(page, t);
    await check("sheet");
    assert.equal(await page.locator(".kit-handle").getAttribute("aria-label"), t.close);
    await page.keyboard.press("Escape");
    await sheetOf(page).waitFor({ state: "detached" });
    assert.ok(await hasFocus(page.getByRole("button", { name: t.openSheet })), "focus returns");

    const trigger = page.getByRole("button", { name: t.openConfirm });
    const dialog = page.getByRole("alertdialog");
    const presses = page.locator(".preview-page header p");
    for (const dismiss of [() => page.keyboard.press("Escape"), () => page.mouse.click(5, 5)]) {
      await trigger.click();
      await dialog.waitFor();
      await check("dialog");
      assert.ok(await hasFocus(page.locator("[data-kit=cancel]")), "cancel is focused");
      await dismiss();
      await dialog.waitFor({ state: "detached" });
      assert.equal(await presses.textContent(), `${t.presses} 0`, "nothing confirmed");
      assert.ok(await hasFocus(trigger), "focus returns");
    }
    await trigger.click();
    await page.locator("[data-kit=ok]").click();
    assert.equal(await presses.textContent(), `${t.presses} 1`, "the counter sees a confirmation");
    assert.deepEqual(problems, []);
    await page.close();
  });
}

// Records every storage access and every call into a fake native bridge.
function recorder() {
  window.__touched = [];
  const wrap = (object, names) => names.forEach(name => {
    const original = object[name];
    object[name] = function (...args) { window.__touched.push(name); return original.apply(this, args); };
  });
  wrap(Storage.prototype, ["getItem", "setItem", "removeItem", "clear", "key"]);
  wrap(IDBFactory.prototype, ["open", "deleteDatabase", "databases"]);
  const fake = path => new Proxy(function () {}, {
    get: (_, key) => (key === "then" || typeof key === "symbol" ? undefined : fake(`${path}.${key}`)),
    apply: () => { window.__touched.push(path); },
  });
  for (const name of ["__TAURI__", "__TAURI_INTERNALS__"]) window[name] = fake(name);
}

test("R19: every registered screen touches no network, storage or native call", { skip }, async () => {
  assert.equal(server.address().address, "127.0.0.1");
  const first = await open();
  const screens = await first.page.evaluate(() => window.__preview.screens);
  await first.page.close();
  assert.ok(screens.length > 0);
  for (const screen of screens) {
    const { page, problems, external } = await open({ screen, init: recorder });
    const address = page.url();
    assert.ok(await page.getByText(text.zh.badge).isVisible(), `${screen}: preview-only label`);
    const controls = "button:not([disabled]), a[href], input, select, textarea";
    // What cannot be seen cannot be pressed: the file input behind the photo button.
    const shown = scope => scope.locator(controls).filter({ visible: true });
    const layer = page.locator("[role=dialog], [role=alertdialog]");
    const escape = async () => {
      while (await layer.count()) {
        await page.keyboard.press("Escape");
        await layer.first().waitFor({ state: "detached" });
      }
    };
    assert.ok(await shown(page).count() > 0, screen);
    // Counted each time round here too: removing a photo takes its button away.
    for (let i = 0; i < await shown(page).count(); i += 1) {
      await shown(page).nth(i).click();
      if (!await layer.count()) continue;
      // Press what the layer offers, reopening it when a control closed it.
      await settle(page);
      // Counted each time round: a press may add or remove controls.
      for (let j = 0; ; j += 1) {
        if (!await layer.count()) { await shown(page).nth(i).click(); await settle(page); }
        if (j >= await shown(layer.first()).count()) break;
        const control = shown(layer.first()).nth(j);
        if (await control.evaluate(node => !node.closest('[style*="width: 1px"]'))) await control.click();
        await settle(page);
        // A layer over the layer (a picker): press what follows its close handle, then close it.
        if (await layer.count() < 2) continue;
        const above = shown(layer.nth(1));
        if (await above.count() > 1) { await above.nth(1).click(); await settle(page); }
        while (await layer.count() > 1) {
          await page.keyboard.press("Escape");
          await layer.nth(1).waitFor({ state: "detached" });
        }
      }
      await escape();
    }
    assert.deepEqual(await page.evaluate(() => window.__touched), [], screen);
    assert.deepEqual([external, problems, page.url()], [[], [], address], screen);
    await page.close();
  }
});

const sources = async directory => Promise.all((await readdir(new URL(directory, root)))
  .filter(name => /\.(css|jsx|js|mjs)$/.test(name))
  .map(async name => [`${directory}${name}`, await readFile(new URL(`${directory}${name}`, root), "utf8")]));

test("R19: neither build takes in the preview", async () => {
  for (const offline of [false, true]) {
    const inputs = Object.keys((await buildUI({ offline, metafile: true })).metafile.inputs);
    assert.ok(inputs.includes("ui/bootstrap.jsx"));
    assert.deepEqual(inputs.filter(name => /tests\/preview|android-preview/.test(name)), [], `offline: ${offline}`);
  }
});

// Variables the Android shell reads that tokens.css does not define, each with where it is defined. Only for
// ui/android/.
const SHELL_VARIABLES = [
  "--mobile-nav-safe-bottom", // public/pages-858.css
  "--ll-safe-top", "--ll-safe-right", "--ll-safe-left", // set by ui/android/native.js
  "--ll-dialog-max", // ui/android/shell.css, which also reads it
];

test("R19: every screen of the preview is part of the Android app", async () => {
  const inputs = new Set(Object.keys((await buildUI({ offline: true, android: true, metafile: true })).metafile.inputs));
  const shown = [];
  for (const file of ["screens.jsx", "mood-screens.jsx"]) { // the components page shows parts, not screens
    shown.push(...[...(await readFile(new URL(`tests/preview/${file}`, root), "utf8")).matchAll(/from "\.\.\/\.\.\/(ui\/android\/[^"]+\.jsx)"/g)].map(match => match[1]));
  }
  for (const screen of ["Welcome", "capture/CaptureSheet"]) assert.ok(shown.includes(`ui/android/${screen}.jsx`), `${screen} is previewed`);
  assert.deepEqual(shown.filter(file => !inputs.has(file)), []);
});

test("R19: screens come from ui/, and no look is hard-coded", async () => {
  const imports = async file => [...(await readFile(new URL(file, root), "utf8")).matchAll(/^import .*?from "([^"]+)"|^import "([^"]+)"/gm)].map(match => match[1] || match[2]);
  const registry = (await imports("tests/preview/screens.jsx")).filter(from => !from.startsWith("../../ui/"));
  // mood-screens.jsx only registers placeholder state for screens of ui/, so it is held to the same imports.
  assert.deepEqual(registry, ["react", "./ComponentsPage.jsx", "./mood-screens.jsx"]);
  for (const file of ["ComponentsPage.jsx", "mood-screens.jsx"]) {
    assert.deepEqual((await imports(`tests/preview/${file}`)).filter(from => !from.startsWith("../../ui/")), ["react"], file);
  }

  const tokens = await readFile(new URL("public/tokens.css", root), "utf8");
  const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]));
  const bad = [];
  for (const [file, code] of [...await sources("ui/kit/"), ...await sources("ui/android/"), ...await sources("tests/preview/")]) {
    if (!/\.(css|jsx)$/.test(file)) continue;
    // Popover.jsx is the Web kit that was here before; it is not an Android component.
    if (file.endsWith("Popover.jsx")) continue;
    const plain = code.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of plain.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:white|black)\b(?=\s*[;,)])/g)) bad.push(`${file}: ${match[0]}`);
    for (const match of plain.matchAll(/var\((--[\w-]+)/g)) if (!defined.has(match[1]) && !(file.startsWith("ui/android/") && SHELL_VARIABLES.includes(match[1]))) bad.push(`${file}: undefined ${match[1]}`);
    for (const match of plain.matchAll(/(border(?:-[a-z]+)*-radius|box-shadow)\s*:\s*([^;}]+)/g)) {
      const allowed = match[1] === "box-shadow" ? /^(var\(--[\w-]+(, none)?\)|none)$/ : /^((var\(--[\w-]+\)|999px|50%|0)(\s+|$))+$/;
      if (!allowed.test(match[2].trim())) bad.push(`${file}: ${match[1]}: ${match[2]}`);
    }
  }
  assert.deepEqual(bad, []);
});
