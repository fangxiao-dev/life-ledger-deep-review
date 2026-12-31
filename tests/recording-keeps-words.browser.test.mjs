// A recording that was not written into the journal is not lost, and a save only touches its own recording.
import assert from "node:assert/strict";
import { close, draft, failsFor, hosted, noteList, record, save, saved, toast } from "./helpers/voice-page.mjs";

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

hosted("signed out, it says so and saves once signed in again in another tab", async (page, cloud) => {
  await record(page);
  cloud.signedOut = true;
  await save(page);
  await failsFor(page, /Sign in again/);
  cloud.signedOut = false;
  // Signing in: the app loaded a second time on the same storage, as another tab does.
  await page.evaluate(() => { const tab = document.createElement("iframe"); tab.src = location.href; document.body.append(tab); });
  await page.waitForFunction(() => { const tab = document.querySelector("iframe").contentWindow; return tab.LifeLedgerData?.read() && tab.LifeLedgerCore.cloud.syncReady(); });
  await save(page);
  await saved(page);
  assert.deepEqual(await noteList(page), ["Spoken example"]);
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
