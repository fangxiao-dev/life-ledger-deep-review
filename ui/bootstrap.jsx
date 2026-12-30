/* global __LL_ANDROID__ */
import { App, mount as mountRoot } from "./app.jsx";
import { AndroidApp } from "./android/AndroidApp.jsx";

// Each build has one root; the flag is constant, so the other tree is dropped from the bundle.
export const mount = () => mountRoot(__LL_ANDROID__ ? AndroidApp : App);
export { runtime } from "./start.js";
import { mountToday, mountWeek, mountReview } from "./index.jsx";

// Called by state-store.js after the page scripts ran: starts the live React parts that read their data.
export function start() {
  const today = mountToday(globalThis.LifeLedgerFoundation);
  const week = mountWeek(globalThis.LifeLedgerFoundation.week);
  const review = mountReview(globalThis.LifeLedgerFoundation.review);
  globalThis.LifeLedgerUI = { notify() { today?.notify(); week?.notify(); review?.notify(); } };
}
