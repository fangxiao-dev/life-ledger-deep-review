// The kit looks the same with and without the app's global stylesheets.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import { browser, root, skip, url } from "./preview/harness.mjs";
import { styleDiff } from "./preview/styleDiff.mjs";
import { text } from "./preview/text.js";

// Independent pages, so both comparisons run at once.
describe("style parity", { concurrency: true }, () => {
for (const [name, options] of [
  ["light, zh, 412", { lang: "zh", width: 412, theme: "light" }],
  ["dark, de, 360, touch", { lang: "de", width: 360, theme: "dark", hasTouch: true, isMobile: true }],
]) {
  test(`the kit computes the same styles under the app's stylesheets (${name})`, { skip }, async () => {
    const found = await styleDiff(browser, url, text[options.lang], options);
    const linked = [...(await readFile(new URL("public/index.html", root), "utf8")).matchAll(/rel="stylesheet"/g)].length;
    assert.equal(found.sheets[1] - found.sheets[0], linked, "every app stylesheet is loaded");
    assert.ok(found.compared > 500, `compared ${found.compared}`);
    assert.equal(found.extra, 0);
    assert.deepEqual(found.diffs, []);
  });
}
});
