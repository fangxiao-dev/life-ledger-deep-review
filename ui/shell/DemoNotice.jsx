// "This is fictional sample data" with the way out of it. `s` is the shell snapshot.
import React from "react";
import { resetPreviewDemoWorkspace, clearDemoWorkspace } from "../demo.js";

export function DemoNotice({ s }) {
  return (
    <aside className="demo-workspace-notice" id="demoWorkspaceNotice" hidden={!s.demo} aria-live="polite">
      <p id="demoWorkspaceNoticeText">{s.demo ? s.demoMessage : ""}</p>
      <div className="demo-workspace-actions">
        <button className="secondary-button" id="demoPreviewReset" type="button" hidden={!s.demoPreview || !s.demoUnchanged}
          aria-label={s.demoReset || undefined} onClick={() => resetPreviewDemoWorkspace()}>{s.demoReset}</button>
        <button className="secondary-button" id="clearDemoWorkspace" type="button" hidden={!s.demoUnchanged} aria-label={s.demoClear || undefined}
          onClick={() => clearDemoWorkspace()}>{s.demoClear}</button>
      </div>
    </aside>
  );
}
