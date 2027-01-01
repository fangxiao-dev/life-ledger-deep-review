// What the dialog says about a recording that is not the one in front of the user, or that came back.
import assert from "node:assert/strict";
import { close, draft, failsFor, hosted, notice, open, record, save, start, today } from "./helpers/voice-page.mjs";

hosted("a first one saved only on this device is called the previous one", async (page, cloud) => {
  await record(page);
  cloud.noUpload = true;
  const release = cloud.hold();
  await save(page);
  await close(page);
  await open(page);
  await start(page);
  release();
  await failsFor(page, /Your previous recording is saved on this device/);
});

hosted("one that came back keeps its day after failing again", async (page, cloud) => {
  const day = await today(page);
  await record(page);
  cloud.down = true;
  await save(page);
  await failsFor(page, /This has not been added/);
  await close(page);
  await page.evaluate(() => LifeLedgerPage.selectPlanningDate("2026-01-05"));
  await open(page);
  assert.match(await notice(page), new RegExp(day));
  await save(page);
  await page.locator("#voiceSave:enabled").waitFor();
  assert.match(await notice(page), new RegExp(`previous recording \\(${day}\\) has not been added`));
});

hosted("the sign-in line comes back with the draft", async (page, cloud) => {
  await record(page);
  cloud.signedOut = true;
  await save(page);
  await failsFor(page, /sign in again/i);
  await close(page);
  await open(page);
  assert.equal(await draft(page).inputValue(), "Spoken example");
  assert.match(await notice(page), /sign in again/i);
});
