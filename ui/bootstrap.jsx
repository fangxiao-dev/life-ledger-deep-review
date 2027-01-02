/* global __LL_ANDROID__ */
import { App, mount as mountRoot } from "./app.jsx";
import { AndroidApp, firstRun } from "./android/AndroidApp.jsx";
import { runtime as appRuntime } from "./start.js";

// Each build has one root; the flag is constant, so the other tree is dropped from the bundle. The Android app first
// looks at the records: without them it shows the welcome screens and starts nothing that could write.
export const mount = () => (__LL_ANDROID__ ? firstRun.mount(mountRoot, AndroidApp) : mountRoot(App));
export const runtime = () => (__LL_ANDROID__ && firstRun.welcoming() ? firstRun.runtime() : appRuntime());
import { mountToday, mountWeek, mountReview } from "./index.jsx";

// Called by state-store.js after the page scripts ran: starts the live React parts that read their data.
export function start() {
  if (__LL_ANDROID__ && firstRun.welcoming()) return;
  const today = mountToday(globalThis.LifeLedgerFoundation);
  const week = mountWeek(globalThis.LifeLedgerFoundation.week);
  const review = mountReview(globalThis.LifeLedgerFoundation.review);
  globalThis.LifeLedgerUI = { notify() { today?.notify(); week?.notify(); review?.notify(); } };
}
