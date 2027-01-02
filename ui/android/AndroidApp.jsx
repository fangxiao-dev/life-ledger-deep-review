// Root of the Android page tree. Only the Android build loads it: the others get a stub (scripts/build-ui.mjs),
// so nothing reached from here, styles included, is in the Web or Mac bundles. In this folder only style sheets
// count as side effects (package.json next to this file): a bare `import "./x.js"` would be dropped silently, so
// tests/legacy-boundaries.test.mjs forbids it. Import a name and call it.
import React, { useLayoutEffect, useState } from "react";
import { Overlays } from "../shell/Overlays.jsx";
import { TodayView } from "../views/Today.jsx";
import { TimelineView } from "../views/Timeline.jsx";
import { LedgerView } from "../views/Ledger.jsx";
import { HabitsView } from "../views/Habits.jsx";
import { AndroidTopBar, AndroidTabBar, AndroidDemoNotice } from "./AndroidNav.jsx";
import { CaptureHost } from "./capture/CaptureHost.jsx";
import { pageState } from "../page.js";
import { renderAll } from "../page-render.js";
import "./shell.css";

export { firstRun } from "./FirstRun.jsx";

// The markup the pages start with is Chinese and counts "0/3" until the first render (after the last script): hidden,
// its layout kept, until then. A script that failed to load, or 10 s without a render, shows it all the same, never a
// blank app for good; when the language is known by then, the pages are rendered first, so that they are in it.
function useFirstRender() {
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    // Whichever comes first, the render, a failed script or the 10 s, ends the wait, once: a render on the timer later
    // would undo what the user opened meanwhile.
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener("life-ledger-rendered", show);
      document.removeEventListener("error", failed, true);
    };
    const show = () => { end(); setShown(true); };
    const giveUp = () => {
      end(); // first: the render below sends the event
      // A start that broke halfway may not be able to render: shown as it is then.
      if (pageState.currentLang) try { renderAll(); } catch (error) { console.warn("Life Ledger: render failed", error); }
      setShown(true);
    };
    // A script's load error does not bubble: taken while it is captured.
    const failed = event => { if (event.target.tagName === "SCRIPT") giveUp(); };
    window.addEventListener("life-ledger-rendered", show);
    document.addEventListener("error", failed, true);
    const timer = setTimeout(giveUp, 10_000);
    return end;
  }, []);
  return shown;
}

// The four old pages stay mounted (start-up code looks for their nodes); no desktop sidebar, top bar or pages.
// `main-content` keeps the shared page padding rules; `.app-shell` is left out, it reserves a sidebar column.
export function AndroidApp() {
  const shown = useFirstRender();
  return (
    <>
      <div className="ll-android">
        <AndroidTopBar />
        <main className="main-content" style={shown ? undefined : { visibility: "hidden" }}>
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
