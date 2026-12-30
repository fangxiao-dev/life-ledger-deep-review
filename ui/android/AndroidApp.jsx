// Root of the Android page tree. Only the Android build loads it: the others get a stub (scripts/build-ui.mjs),
// so nothing reached from here, styles included, is in the Web or Mac bundles. In this folder only style sheets
// count as side effects (package.json next to this file): a bare `import "./x.js"` would be dropped silently, so
// tests/legacy-boundaries.test.mjs forbids it. Import a name and call it.
import React from "react";
import { App } from "../app.jsx";

// The Android screens attach here; until they do, Android shows the shared page as before.
export function AndroidApp() {
  return <App />;
}
