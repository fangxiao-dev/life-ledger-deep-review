// The hosted edition's voice dialog against a cloud that can be slow, unreachable or signed out.
import assert from "node:assert/strict";
import { both, fakeRecorder } from "./midnight-page.mjs";

// What the cloud holds is what was uploaded last. hold() keeps the next request waiting until the returned call.
async function fakeCloud(page) {
  const cloud = { down: false, signedOut: false, noUpload: false, stored: undefined, revision: 1, held: null, requests: 0 };
  cloud.hold = () => { let release; cloud.held = new Promise(resolve => { release = resolve; }); return release; };
  cloud.serve = target => target.route("**/api/state*", async route => {
    const held = cloud.held;
    cloud.held = null;
    await held;
    cloud.requests++;
    const put = route.request().method() === "PUT";
    if (cloud.down || (put && cloud.noUpload)) return route.abort("internetdisconnected");
    if (cloud.signedOut) return route.fulfill({ status: 401, json: {} });
    if (!put && !cloud.stored) return route.fulfill({ status: 404, json: {} }); // an empty cloud: the app uploads its own
    if (put) { cloud.stored = route.request().postDataJSON().payload; cloud.revision++; }
    return route.fulfill({ json: { ok: true, revision: cloud.revision, ...(put ? {} : { payload: cloud.stored }) } });
  });
  await cloud.serve(page);
  return cloud;
}

export const ready = page => page.waitForFunction(() => window.LifeLedgerData?.read() && LifeLedgerCore.cloud.syncReady());
export async function recorder(page) {
  const sent = await fakeRecorder(page);
  // The words of the next recordings, in order; the last one stays.
  const words = ["Spoken example"];
  await page.route("**/api/voice-review", route => {
    const text = words.length > 1 ? words.shift() : words[0];
    return route.fulfill({ json: { reflection: text, transcript: text } });
  });
  return { sent, words };
}
export function hosted(name, run) {
  both(name, undefined, async page => {
    const cloud = await fakeCloud(page);
    await page.reload(); // the first start found no cloud
    await ready(page);
    const { words } = await recorder(page);
    await run(page, cloud, words);
  }, "mode=cloudflare");
}

export const dialog = page => page.locator("#voiceReflectionDialog");
export const draft = page => page.locator("#voiceDraft");
export const notice = async page => (await page.locator("#voiceNotice").isVisible()) ? page.locator("#voiceNotice").innerText() : "";
export const toast = (page, text) => page.locator("#toast.show", { hasText: text }).waitFor();
export async function open(page, button = "#voiceReflectionButton") {
  await page.locator(button).click();
  await dialog(page).waitFor({ state: "visible" });
}
export async function start(page) {
  await page.locator("#voicePrimary").click();
  await page.locator("#voicePause").waitFor({ state: "visible" });
}
export async function finish(page) {
  await page.locator("#voicePrimary").click();
  await draft(page).waitFor({ state: "visible" });
}
export async function record(page, button) { await open(page, button); await start(page); await finish(page); }
export const save = page => page.locator("#voiceSave").click();
// Waits for an answer of the dialog, and says which one came when it is not the expected one.
const answered = (page, then) => page.waitForFunction(then => {
  const node = document.querySelector("#voiceReflectionDialog");
  return !node.open || node.dataset.voicePhase === "error" || (then === "notice" && node.querySelector("#voiceNotice:not([hidden])"));
}, then, { timeout: 20000 });
const shown = page => dialog(page).evaluate(node => node.open ? `open, ${node.dataset.voicePhase}: ${node.querySelector("#voiceError").textContent}` : "closed");
export async function saved(page) {
  await answered(page, "close");
  assert.equal(await shown(page), "closed");
}
export const close = async page => { await page.locator("#voiceClose").click(); await saved(page); };
export const today = page => page.evaluate(() => LifeLedgerPage.page.selectedPlanningDate);
// Every day note that has something in it.
export const notes = page => page.evaluate(() => Object.fromEntries(Object.entries(LifeLedgerData.read().logs).filter(([, log]) => log.note).map(([date, log]) => [date, log.note])));
export const noteList = async page => Object.values(await notes(page));
export async function failsFor(page, pattern) {
  await answered(page, "notice");
  assert.match(await notice(page), pattern, await shown(page));
}
