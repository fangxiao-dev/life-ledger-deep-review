// The Android shell (S-shell): what goes into each build, and that the Android one starts.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";
import { serve } from "./helpers/static-server.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { onAndroid as onPhone, ready } from "./helpers/android-page.mjs";
import { existingUser } from "./helpers/existing-user.mjs";
import { assertUIBuilt, buildUI } from "../scripts/build-ui.mjs";
import { prepare, REMOVE_FILES } from "../scripts/android-prepare.mjs";

before(assertAndroidDistFresh);

async function bundledModules(options) {
  const { metafile } = await buildUI({ ...options, metafile: true });
  return Object.values(metafile.outputs).flatMap(output => Object.keys(output.inputs));
}
const fromAndroidFolder = modules => modules.filter(name => name.startsWith("ui/android/"));
const read = name => readFile(join(androidDist, name), "utf8");
const styleSheets = html => [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(match => match[1]);
const sharedSheets = async () => styleSheets(await readFile(new URL("../public/index.html", import.meta.url), "utf8"));
const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
// The shared sheets in their order, then ui/index.css exactly when the build made one (never a dead link).
async function assertStyleSheets(dist) {
  const built = await access(join(dist, "ui/index.css")).then(() => true, () => false);
  assert.deepEqual(styleSheets(await readFile(join(dist, "index.html"), "utf8")),
    [...(await sharedSheets()).flatMap(href => href.includes("tokens.css") ? [href, `./android/fonts.css?v=${version}`] : [href]), ...(built ? [`./ui/index.css?v=${version}`] : [])]);
}

// Stands in for a style sheet of an Android screen, without writing one into ui/: the Android root "imports" it.
// Same selector weight as the shared `body` colour, so it only shows if it is loaded after the shared sheets.
const styleFixture = {
  name: "style-fixture",
  setup(b) {
    b.onLoad({ filter: /[\\/]ui[\\/]android[\\/]AndroidApp\.jsx$/ }, async ({ path }) =>
      ({ contents: `import "fixture:style";\n${await readFile(path, "utf8")}`, loader: "jsx", resolveDir: dirname(path) }));
    b.onResolve({ filter: /^fixture:style$/ }, () => ({ path: "fixture.css", namespace: "style-fixture" }));
    b.onLoad({ filter: /./, namespace: "style-fixture" }, () => ({ contents: "body { color: rgb(1, 2, 3); }", loader: "css" }));
  },
};

async function onAndroid(dist, run) {
  const server = await serve(dist);
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  // "chromium" channel: the full browser, so no separate headless shell is needed.
  const browser = await chromium.launch({ headless: true, channel: "chromium" });
  try {
    const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
    // The shared style sheet asks Google Fonts; the app cannot reach it, and the test must not depend on it.
    await context.route(url => url.hostname !== "127.0.0.1", route => route.fulfill({ contentType: "text/css", body: "" }));
    await existingUser(context);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(server.url, { waitUntil: "load" });
    await page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
}

test("R1: Web and Mac bundles hold no Android page code", async () => {
  await assertUIBuilt(); // the committed public/ bundle (Web and Mac ship it) is exactly the build inspected here
  assert.deepEqual(fromAndroidFolder(await bundledModules({})), []);
  assert.notDeepEqual(fromAndroidFolder(await bundledModules({ android: true, offline: true })), [], "the probe can see Android modules");
});

test("R1: the Android product has no cloud sync files, calendar API, updater or service worker", async () => {
  for (const name of REMOVE_FILES) await assert.rejects(access(join(androidDist, name)), name);
  const shipped = `${await read("index.html")}\n${await read("ui/index.js")}\n${await read("core.js")}`;
  // Not covered: the bring-your-own-key AI code (core.js) and the voice check-in (/api/voice-review), which this
  // build still carries.
  for (const marker of ["cloudbase-sync.js", "_init_tcb-env.js", "cloudbase-sdk", "./api/state", "/api/calendar/", "/api/photos", "/api/wall", "check_for_updates", "mac-updates", "./sw.js"]) {
    assert.equal(shipped.split(marker).length - 1, 0, marker);
  }
});

test("the Android build starts on Today with no console errors", { skip: !hasPlaywright }, async () => {
  await assertStyleSheets(androidDist);
  await onAndroid(androidDist, async page => {
    assert.equal(await page.evaluate(() => document.body.dataset.activeView), "today");
    assert.equal(await page.locator("#todayView").isVisible(), true);
    await page.waitForTimeout(1500); // idle-time script loading
  });
});

test("Android style sheets apply on Android and stay out of Web and Mac", { skip: !hasPlaywright }, async () => {
  const web = await buildUI({ plugins: [styleFixture] });
  assert.deepEqual(web.outputFiles.filter(file => file.path.endsWith(".css")).map(file => file.text), []);

  const dist = await mkdtemp(join(tmpdir(), "ll-android-style-"));
  try {
    await prepare(dist, { uiPlugins: [styleFixture] });
    await access(join(dist, "ui/index.css"));
    await assertStyleSheets(dist);
    await onAndroid(dist, async page => {
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).color), "rgb(1, 2, 3)");
    });
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});

const DISPLAY_KEY = "life-ledger-android-display-v1";
const display = value => ({ init: `localStorage.setItem("${DISPLAY_KEY}", ${JSON.stringify(value)});` });
const look = page => page.evaluate(() => ({
  label: parseFloat(getComputedStyle(document.querySelector(".ll-android-nav .kit-tab-label")).fontSize),
  reduced: document.documentElement.classList.contains("motion-reduced"),
}));

test("R16: the app starts with the platform values and the bundled font, and asks no other host", { skip: !hasPlaywright }, () => onPhone(async (page, { errors, external }) => {
  const found = await page.evaluate(async () => {
    await document.fonts.ready;
    const style = getComputedStyle(document.documentElement);
    return {
      flags: Object.keys(document.documentElement.dataset).filter(name => name.startsWith("android") || name.startsWith("desktop")),
      paper: style.getPropertyValue("--paper").trim(),
      fonts: [...document.fonts].filter(face => face.family.includes("Plus Jakarta")).map(face => face.status),
    };
  });
  assert.deepEqual(found, { flags: ["androidApp"], paper: "#f5f6f8", fonts: ["loaded"] });
  assert.deepEqual([external, errors], [[], []]);
}));

test("R17: the saved display settings apply at start; missing or broken ones are the defaults", { skip: !hasPlaywright }, async () => {
  const seen = {};
  for (const [name, value] of Object.entries({
    missing: null, broken: "{", nothing: "null",
    large: JSON.stringify({ fontScale: "large", reducedMotion: false }),
    reduced: JSON.stringify({ fontScale: "normal", reducedMotion: true }),
  })) {
    await onPhone(async (page, { errors }) => {
      seen[name] = await look(page);
      if (name === "missing") {
        // The system setting still wins over reducedMotion: false.
        await page.evaluate(([key]) => localStorage.setItem(key, JSON.stringify({ reducedMotion: false })), [DISPLAY_KEY]);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.reload();
        await ready(page);
        assert.equal((await look(page)).reduced, true);
      }
      assert.deepEqual(errors, []);
    }, value === null ? {} : display(value));
  }
  assert.equal(seen.missing.reduced, false);
  assert.deepEqual([seen.broken, seen.nothing], [seen.missing, seen.missing]);
  assert.ok(seen.large.label > seen.missing.label, `${seen.large.label} > ${seen.missing.label}`);
  assert.equal(seen.large.reduced, false);
  assert.deepEqual(seen.reduced, { label: seen.missing.label, reduced: true });
});

for (const lang of ["zh", "en", "de"]) {
  test(`R5: ${lang}, 360 wide, large text: tab labels stay on one line`, { skip: !hasPlaywright }, () => onPhone(async page => {
    await page.evaluate(() => document.fonts.ready);
    const labels = await page.locator(".ll-android-nav .kit-tab-label").evaluateAll(nodes => nodes.map(node => ({
      lines: node.getClientRects().length,
      tall: node.getBoundingClientRect().height > 1.8 * parseFloat(getComputedStyle(node).fontSize),
      over: node.scrollWidth > node.closest(".kit-tab").clientWidth,
    })));
    assert.deepEqual(labels, Array(4).fill({ lines: 1, tall: false, over: false }));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  }, { lang, width: 360, ...display(JSON.stringify({ fontScale: "large" })) }));
}

test("R17: clearing this device keeps the display settings", { skip: !hasPlaywright }, () => onPhone(async page => {
  const value = JSON.stringify({ fontScale: "large", reducedMotion: true });
  await page.evaluate(([key, v]) => { localStorage.setItem(key, v); localStorage.setItem("life-ledger-probe", "1"); }, [DISPLAY_KEY, value]);
  page.on("dialog", dialog => dialog.accept());
  await page.click(".ll-android-gear");
  await Promise.all([page.waitForEvent("load"), page.click("#settingsClearLocal")]);
  await page.waitForFunction(() => localStorage.getItem("life-ledger-probe") === null); // the rest of a clear goes at the next start
  assert.deepEqual(await page.evaluate(([key]) => [localStorage.getItem(key), localStorage.getItem("life-ledger-probe")], [DISPLAY_KEY]), [value, null]);
}));
