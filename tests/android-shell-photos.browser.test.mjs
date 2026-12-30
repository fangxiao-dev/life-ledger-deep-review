// The photo paths that stay on the device in the Android build (S-shell): add through the real controls, reload,
// still there. Insight screenshots are not covered: the local edition cannot open the Insights page.
import { existingUser } from "./helpers/existing-user.mjs";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";
import { serve } from "./helpers/static-server.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";

// A 64 x 64 one-colour PNG.
function png() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 64, 0, 0, 0, 64, 8, 2, 0, 0, 0]);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(64 * 3, 0x80)]);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(64).fill(line)))), chunk("IEND", Buffer.alloc(0))]);
}
const picture = { name: "square.png", mimeType: "image/png", buffer: png() };

let server, browser;
before(async () => {
  await assertAndroidDistFresh();
  if (!hasPlaywright) return;
  server = await serve(androidDist);
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  // "chromium" channel: the full browser, so no separate headless shell is needed.
  browser = await chromium.launch({ headless: true, channel: "chromium" });
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function onAndroid(run) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  const remote = [], errors = [];
  context.on("request", request => {
    const url = new URL(request.url());
    if (!/^https?:$/.test(url.protocol)) return;
    // The Google Fonts import of the shared style sheet is still there (removed by a later ticket); it is stubbed.
    if (url.hostname === "fonts.googleapis.com") return;
    if (url.hostname !== "127.0.0.1" || url.pathname.startsWith("/api/")) remote.push(request.url());
  });
  await context.route(url => url.hostname !== "127.0.0.1", route => route.fulfill({ contentType: "text/css", body: "" }));
  await existingUser(context);
  const page = await context.newPage();
  page.on("dialog", dialog => dialog.accept()); // "Delete this photo?"
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const ready = () => page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets);
  try {
    await page.goto(server.url, { waitUntil: "load" });
    await ready();
    await page.click("[data-tc-onboard-dismiss]"); // the first-run hint covers part of Today on a phone
    await run(page, async () => {
      await page.evaluate(() => window.LifeLedgerStateStore.flush());
      await page.reload({ waitUntil: "load" });
      await ready();
    });
    assert.deepEqual(remote, []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

// Waits for the picture to have decoded, so a broken object URL does not count as present.
const shown = image => image.evaluate(node => node.decode().then(() => node.naturalWidth));

test("a mood photo stays on the device across a reload, and deleting it sticks", { skip: !hasPlaywright }, () => onAndroid(async (page, reload) => {
  const thumbs = page.locator("#moodPhotoList img");
  const openMoodNote = async () => {
    await page.click('#quickMood button[data-mood="平静"]');
    await page.locator("#moodReasonDialog[open] #moodPhotoAdd:enabled").waitFor();
  };
  await openMoodNote();
  await page.setInputFiles("#moodPhotoInput", picture);
  await thumbs.first().waitFor();
  await reload();
  await openMoodNote();
  await thumbs.first().waitFor();
  assert.equal(await thumbs.count(), 1);
  assert.equal(await shown(thumbs.first()), 64);

  await page.click("#moodPhotoList .mood-photo-remove");
  await thumbs.first().waitFor({ state: "detached" });
  await reload();
  await openMoodNote();
  await page.waitForTimeout(500); // the list is read from IndexedDB after the dialog opens
  assert.equal(await thumbs.count(), 0);
}));

test("a photo wall picture stays on the device across a reload", { skip: !hasPlaywright }, () => onAndroid(async (page, reload) => {
  const image = page.locator('#todayView > [data-card="wall"] .tw-wall-stage img');
  await page.click('#todayView > [data-card="wall"] .tw-wall-stage');
  await page.setInputFiles(".tw-wall-set .tw-wall-files", picture);
  await image.waitFor({ state: "attached" });
  await reload();
  await image.waitFor({ state: "attached" });
  assert.equal(await shown(image), 64);
}));
