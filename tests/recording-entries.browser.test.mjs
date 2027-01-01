// Each recording and each entry of the voice dialog on its own: nothing is merged, kept or added a second time.
import assert from "node:assert/strict";
import { close, dialog, draft, hosted, noteList, open, record, save, saved } from "./helpers/voice-page.mjs";
import { openEditor, openView, outputs } from "./helpers/midnight-page.mjs";

hosted("two recordings with the same words are two entries", async page => {
  for (let i = 0; i < 2; i++) { await record(page); await save(page); await saved(page); }
  assert.deepEqual(await noteList(page), ["Spoken example\n\nSpoken example"]);
});

hosted("closing before saving keeps nothing", async page => {
  await record(page);
  await close(page);
  await open(page);
  assert.equal(await dialog(page).getAttribute("data-voice-phase"), "ready");
  assert.equal(await draft(page).inputValue(), "");
});

hosted("a failed transcription can be tried again", async page => {
  await page.route("**/api/voice-review", route => route.fulfill({ status: 500, json: { code: "VOICE_PROCESSING_FAILED" } }), { times: 1 });
  await open(page);
  await page.locator("#voicePrimary").click();
  await page.locator("#voicePause").waitFor({ state: "visible" });
  await page.locator("#voicePrimary").click();
  await page.locator("#voiceRetry").click();
  await draft(page).waitFor({ state: "visible" });
  assert.equal(await draft(page).inputValue(), "Spoken example");
});

hosted("the weekly reflection and the larger window get the words once, also without a connection", async (page, cloud) => {
  await openView(page, "week");
  await openEditor(page);
  cloud.down = true;
  await record(page, ".week-review-content .field-voice-button");
  await save(page);
  await saved(page);
  assert.deepEqual(Object.values(await outputs(page)), ["Spoken example"]);
  assert.deepEqual(await noteList(page), []);
  await openView(page, "today");
  await page.locator("#journalPopoutButton").click();
  await record(page, "#journalPopoutDictate");
  await save(page);
  await saved(page);
  assert.equal(await page.locator("#journalPopoutText").inputValue(), "Spoken example");
  assert.deepEqual(await noteList(page), ["Spoken example"]);
  assert.deepEqual(Object.values(await outputs(page)), ["Spoken example"]);
});
