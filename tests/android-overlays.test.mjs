// The entry panel takes a physical keyboard's keys while nothing lies over it, and knows "over it" by the class
// kit-scrim and by open <dialog> elements (ui/android/capture/hardware-input.js). So every surface the kit or the app
// can put over it carries that class. A new kind of overlay fails here until it does, or the input learns of it.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const sources = ["ui/kit", "ui/android"].flatMap(folder => fs.readdirSync(new URL(`${folder}/`, root), { recursive: true })
  .filter(name => /\.jsx?$/.test(name)).map(name => [`${folder}/${name.replaceAll("\\", "/")}`, fs.readFileSync(new URL(`${folder}/${name.replaceAll("\\", "/")}`, root), "utf8")]));
const count = (text, pattern) => (text.match(pattern) || []).length;

test("every modal overlay of the kit and the app is a kit-scrim", () => {
  let overlays = 0;
  for (const [name, text] of sources) {
    const all = count(text, /<ModalOverlay\b/g);
    assert.equal(count(text, /<ModalOverlay className="kit-scrim[ "]/g), all, `${name}: a ModalOverlay without the class kit-scrim`);
    overlays += all;
  }
  assert.ok(overlays >= 2, "the sheets and the confirm dialog are seen");
});

test("nothing else can lie over the panel unseen", () => {
  for (const [name, text] of sources) {
    // Other ways to float something above the page. An old <dialog> counts itself (the input looks for dialog[open]).
    assert.doesNotMatch(text, /createPortal|\b(?:DialogTrigger|MenuTrigger|TooltipTrigger|ComboBox|Popover|Select)\b[^;\n]*from "react-aria|<(?:Popover|Menu|Select|Tooltip|ComboBox)\b/, name);
    // The kit's floating menu (no backdrop) is the old pages'; over the panel it would have to be a kit-scrim.
    if (name.startsWith("ui/android/")) assert.doesNotMatch(text, /kit\/Popover\.jsx/, `${name}: a floating surface without kit-scrim`);
    if (/role="(?:alert)?dialog"/.test(text)) assert.match(text, /<ModalOverlay\b/, `${name}: a dialog outside a modal overlay`);
  }
  assert.match(fs.readFileSync(new URL("ui/android/capture/hardware-input.js", root), "utf8"), /"\.kit-scrim, dialog\[open\]"/);
});
