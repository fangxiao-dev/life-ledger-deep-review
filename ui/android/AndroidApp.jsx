// Root of the Android page tree. Only the Android build loads it: the others get a stub (scripts/build-ui.mjs),
// so nothing reached from here, styles included, is in the Web or Mac bundles. In this folder only style sheets
// count as side effects (package.json next to this file): a bare `import "./x.js"` would be dropped silently, so
// tests/legacy-boundaries.test.mjs forbids it. Import a name and call it.
import React from "react";
import { Overlays } from "../shell/Overlays.jsx";
import { TodayView } from "../views/Today.jsx";
import { TimelineView } from "../views/Timeline.jsx";
import { LedgerView } from "../views/Ledger.jsx";
import { HabitsView } from "../views/Habits.jsx";
import { AndroidTopBar, AndroidTabBar, AndroidDemoNotice } from "./AndroidNav.jsx";
import { CaptureHost } from "./capture/CaptureHost.jsx";
import "./shell.css";

export { firstRun } from "./FirstRun.jsx";

// The four old pages stay mounted (start-up code looks for their nodes); no desktop sidebar, top bar or pages.
// `main-content` keeps the shared page padding rules; `.app-shell` is left out, it reserves a sidebar column.
export function AndroidApp() {
  return (
    <>
      <div className="ll-android">
        <AndroidTopBar />
        <main className="main-content">
          <AndroidDemoNotice />
          <TodayView />
          <TimelineView />
          <LedgerView />
          <HabitsView />
        </main>
        <AndroidTabBar />
      </div>
      <Overlays />
      <CaptureHost />
    </>
  );
}
