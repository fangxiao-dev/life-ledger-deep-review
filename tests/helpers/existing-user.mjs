// The Android build starts on the welcome screens when there is no record, so tests about the app itself begin as an
// existing user: the starter habits are stored once, before the first load (a test that clears them stays cleared).
import { STARTER_HABITS } from "../../core/config.js";

export const existingUser = context => context.addInitScript(raw => {
  if (sessionStorage.getItem("existing-user")) return;
  sessionStorage.setItem("existing-user", "1");
  if (localStorage.getItem("life-ledger-v1") == null) localStorage.setItem("life-ledger-v1", raw);
}, JSON.stringify({ habits: STARTER_HABITS, meta: { updatedAt: 0, starterPackVersion: 2 } }));
