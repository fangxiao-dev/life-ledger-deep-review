// A recording that was not written into the journal is not lost, and a save only touches its own recording.
import assert from "node:assert/strict";
import { close, draft, failsFor, hosted, noteList, notice, record, save, saved, toast } from "./helpers/voice-page.mjs";

const NOT_ADDED = /This has not been added to your journal yet/;

hosted("without a connection the draft stays, and saving again adds only what it says then", async (page, cloud) => {
  await record(page);
  cloud.down = true;
  await save(page);
  await failsFor(page, NOT_ADDED);
  assert.equal(await draft(page).inputValue(), "Spoken example");
  assert.equal(await draft(page).isEditable(), true);
  assert.deepEqual(await noteList(page), []);
  await draft(page).fill("Edited words");
  cloud.down = false;
  await save(page);
  await saved(page);
  assert.deepEqual(await noteList(page), ["Edited words"]);
});

hosted("while signed out, it says to copy first and saving sends nothing", async (page, cloud) => {
  await record(page);
  cloud.signedOut = true;
  await save(page);
  await failsFor(page, /sign in again/i);
  const stored = JSON.stringify(cloud.stored), before = cloud.requests;
  await save(page);
  await failsFor(page, /sign in again/i);
  await page.waitForTimeout(1000);
  assert.equal(cloud.requests, before, "no request to /api/state");
  assert.match(await notice(page), /Copy it first, then sign in again/);
  assert.equal(JSON.stringify(cloud.stored), stored);
  assert.deepEqual(await noteList(page), []);
  assert.equal(await draft(page).inputValue(), "Spoken example");
});

hosted("while it saves, the text is fixed and only closing is possible", async (page, cloud) => {
  await record(page);
  const release = cloud.hold();
  await save(page);
  assert.equal(await draft(page).isEditable(), false);
  assert.equal(await page.locator("#voiceAgain").isDisabled(), true);
  await close(page);
  release();
  await toast(page, "Voice reflection added");
  assert.deepEqual(await noteList(page), ["Spoken example"]);
});
