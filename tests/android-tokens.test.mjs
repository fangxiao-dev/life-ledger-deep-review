// R16: the Android looks come from the platform layer of public/tokens.css, text pairs keep 4.5:1, the product
// ships the font and never names Google Fonts. R22: nothing outside the Android selectors moved.
import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepare } from "../scripts/android-prepare.mjs";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const tokens = (await read("public/tokens.css")).replace(/\/\*[\s\S]*?\*\//g, "");
// Flat list of [selector, {name: value}]; at-rule wrappers are skipped, their rules are still listed.
const rules = [...tokens.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, selector, body]) =>
  [selector.trim(), Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]))]);
const block = selector => Object.assign({}, ...rules.filter(([found]) => found === selector).map(([, values]) => values));

const light = block("html[data-android-app]");
const dark = { ...light, ...block('html[data-android-app][data-theme="dark"]') };

test("R22: outside the Android selectors the shared values are unchanged and Android names do not exist", () => {
  const web = {
    ":root": { "--paper": "#f5f5f7", "--paper-deep": "#e8e8ed", "--card": "rgba(255, 255, 255, 0.76)", "--ink": "#1d1d1f",
      "--muted": "#636366", "--line": "rgba(29, 29, 31, 0.09)", "--sage": "#68725c", "--sage-light": "#e8eee4",
      "--sage-dark": "#4d5543", "--coral": "#b86b3d", "--amber": "#b86b3d", "--ll-surface-float": "#ffffff", "--tw-surface": "#fff" },
    'html[data-theme="dark"]': { "--paper": "#17191d", "--paper-deep": "#292c32", "--card": "#22252a", "--ink": "#f5f5f7",
      "--muted": "#b7b9c1", "--line": "rgba(255,255,255,.14)", "--sage": "#9bc2ab", "--sage-light": "#30443a",
      "--sage-dark": "#7eaa94", "--coral": "#ff9b87", "--amber": "#f0b96e", "--ll-surface-float": "#1e2630", "--tw-surface": "#17211d" },
  };
  for (const [selector, expected] of Object.entries(web)) {
    const found = block(selector);
    assert.deepEqual(Object.fromEntries(Object.keys(expected).map(name => [name, found[name]])), expected, selector);
  }
  const outside = rules.filter(([selector]) => !selector.includes("data-android-app"));
  const sharedNames = new Set(outside.flatMap(([, values]) => Object.keys(values)));
  const androidOnly = ["--fab-bg", "--brand-ink", "--on-brand", "--coral-text", "--scrim", "--radius-card", "--font-scale"];
  assert.deepEqual(androidOnly.filter(name => sharedNames.has(name)), []);
  assert.ok(!outside.some(([, values]) => Object.values(values).some(value => value.includes("Plus Jakarta"))));
});

test("every Android colour and shadow has its own dark value", () => {
  // A light Android rule beats the shared dark rule (same specificity, later), so a missing one would stay light.
  const darkOwn = block('html[data-android-app][data-theme="dark"]');
  const themed = Object.keys(light).filter(name => !/^--(radius|space|font)-/.test(name));
  assert.deepEqual(themed.filter(name => !(name in darkOwn)), []);
});

const channel = value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = hex => [1, 3, 5].map(at => channel(parseInt(hex.slice(at, at + 2), 16)))
  .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
// [text, background]: what the kit and the Android shell draw, and the semantic pairs of the design.
const PAIRS = [
  ...["--paper", "--card", "--paper-deep", "--container-hi"].map(background => ["--ink", background]),
  ...["--paper", "--card", "--paper-deep"].map(background => ["--muted", background]),
  ["--sage", "--paper"], ["--sage", "--card"], ["--sage-dark", "--sage-light"], ["--coral-text", "--paper"], ["--coral-text", "--card"],
  ["--on-brand", "--brand-ink"], ["--brand-accent", "--brand-ink"], ["--fab-fg", "--fab-bg"],
  ["--good-fg", "--good-soft"], ["--calm-fg", "--calm-soft"], ["--low-fg", "--low-soft"], ["--amber-fg", "--amber-soft"],
];

for (const [theme, values] of [["light", light], ["dark", dark]]) {
  test(`R16: ${theme} text pairs have at least 4.5:1`, () => {
    const low = PAIRS.flatMap(([front, back]) => {
      const colours = name => (values[name].match(/#[0-9a-f]{6}\b/gi) ?? []); // a gradient is checked at every stop
      assert.ok(colours(front).length === 1 && colours(back).length > 0, `${front} on ${back}`);
      return colours(back).map(colour => [front, back, contrast(colours(front)[0], colour).toFixed(2)]).filter(row => row[2] < 4.5);
    });
    assert.deepEqual(low, []);
  });
}

test("R16: Android style sheets hard-code no colour", async () => {
  const bad = [];
  for (const folder of ["ui/android", "ui/kit"]) {
    for (const name of (await readdir(new URL(`../${folder}/`, import.meta.url))).filter(file => file.endsWith(".css"))) {
      const css = (await read(`${folder}/${name}`)).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const match of css.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:white|black)\b(?=\s*[;,)])/g)) bad.push(`${name}: ${match[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("R16: the Android product flags itself before painting, ships the font and never names Google Fonts", async () => {
  const dist = await mkdtemp(join(tmpdir(), "ll-android-tokens-"));
  try {
    await prepare(dist);
    const named = [];
    for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(html|css|js|json|webmanifest)$/.test(entry.name)) continue;
      const path = join(entry.parentPath, entry.name);
      if (/fonts\.(googleapis|gstatic)\.com/.test(await readFile(path, "utf8"))) named.push(entry.name);
    }
    assert.deepEqual(named, []);
    const html = await readFile(join(dist, "index.html"), "utf8");
    assert.match(html, /<html lang="en" data-android-app>/);
    assert.doesNotMatch(html, /data-desktop/);
    // The sheet that states the layer order must still be first: an earlier @layer would reorder the layers.
    assert.match(html.match(/<link rel="stylesheet" href="([^"]+)"/)[1], /^\.\/tokens\.css/);
    assert.ok(html.indexOf("./android/display.js") > 0 && html.indexOf("./android/display.js") < html.indexOf("</head>"));
    for (const name of ["fonts.css", "display.js", "OFL.txt", "plus-jakarta-sans-latin-wght-normal.woff2"]) await access(join(dist, "android", name));
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
  assert.match(await read("public/styles.css"), /fonts\.googleapis\.com/, "Web and Mac keep the request");
});

test("the bundled font leaves the characters old pages use as icons to the system font", async () => {
  const ranges = [...(await read("ui/android/static/fonts.css")).match(/unicode-range:([^;]+);/)[1].matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/gi)]
    .map(([, from, to]) => [parseInt(from, 16), parseInt(to ?? from, 16)]);
  const covered = character => ranges.some(([from, to]) => character.codePointAt(0) >= from && character.codePointAt(0) <= to);
  assert.deepEqual([..."×‹›"].filter(covered), []);
  assert.deepEqual([..."0123456789+−ÄÖÜäöüß€"].filter(character => !covered(character)), []);
});
