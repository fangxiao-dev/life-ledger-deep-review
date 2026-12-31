// Android navigation: the light top bar (settings, "back to today") and the bottom bar (four tabs and "+").
import React, { useSyncExternalStore } from "react";
import { TabBar } from "../kit/TabBar.jsx";
import { shell } from "../shell-store.js";
import { switchToView } from "../boot.js";
import { openCapture } from "../capture-entry.js";
import { goToToday } from "../page-events.js";
import { openSettingsDialog } from "../profile-settings.js";
import { languageText } from "../i18n.js";
import { useDay } from "../views/TodayTop.jsx";
import { ANDROID_TABS } from "../phone-tabs.js";

const stroke = children => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const TABS = {
  today: { label: ["今日", "Today", "Heute"], icon: stroke(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></>) },
  ledger: { label: ["记账", "Money", "Geld"], icon: stroke(<><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M3 10h18" /></>) },
  timeline: { label: ["时间轴", "History", "Verlauf"], icon: stroke(<><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M8 2v4M16 2v4M3 10h18" /></>) },
  habits: { label: ["习惯", "Habits", "Routine"], icon: stroke(<><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M8.5 12.2l2.4 2.4 4.8-5.2" /></>) },
};

// The capture panel over whatever page is shown. The "+" button itself sends the haptic (ui/kit/AddButton.jsx).
function addEntry() {
  openCapture("money", { behind: true }); // TKT-31 changes this to "mood", the spec's default section, once that has its content.
}

const useShell = () => useSyncExternalStore(shell.subscribe, shell.getSnapshot);
const tabLabel = (view, lang) => TABS[view].label[{ zh: 0, de: 2 }[lang] ?? 1];

// Text only, no way to clear from here: the records mixed with the sample may be the user's own, so clearing goes
// through Settings, after a backup. The names in quotes are the Settings buttons.
export function AndroidDemoNotice() {
  if (!useShell().demo) return null;
  return (
    <aside className="demo-workspace-notice" id="demoWorkspaceNotice" aria-live="polite">
      <p>{languageText(
        "这台设备里混有虚构的示例数据。要清空，请先用设置里的“导入与导出”备份，再点“清除本机数据，从空白开始”。",
        "Fictional sample data is mixed into the records on this device. To clear it, first back up with “Import & export” in Settings, then choose “Clear this device and start fresh” there.",
        "Auf diesem Gerät sind fiktive Beispieldaten untergemischt. Zum Löschen zuerst in den Einstellungen über „Import & Export“ sichern, dann dort „Gerät leeren und neu beginnen“ wählen.")}</p>
    </aside>
  );
}

export function AndroidTopBar() {
  const { view, lang } = useShell();
  const day = useDay("today");
  const settings = languageText("设置", "Settings", "Einstellungen");
  return (
    <header className="ll-android-bar">
      {/* for screen readers: which page this is */}
      <h1 className="sr-only">{tabLabel(view, lang)}</h1>
      {view === "today" && day && !day.viewingToday &&
        <button type="button" className="ll-android-back-today" onClick={goToToday}>{languageText("回到今天", "Back to today", "Zurück zu heute")}</button>}
      <button type="button" className="ll-android-gear" id="settingsButton" aria-label={settings} onClick={() => openSettingsDialog()}>
        {stroke(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>)}
      </button>
    </header>
  );
}

export function AndroidTabBar() {
  const { view, lang } = useShell();
  const { viewingToday = true } = useDay("today") || {};
  const select = key => {
    if (key === "today" && view === "today" && !viewingToday) goToToday();
    else switchToView(key);
  };
  return (
    <div className="ll-android-nav">
      <TabBar label={languageText("主导航", "Main navigation", "Hauptnavigation")} selected={view} onSelect={select}
        items={ANDROID_TABS.map(key => ({ key, icon: TABS[key].icon, label: tabLabel(key, lang) }))}
        add={{ label: languageText("记一笔", "Add entry", "Eintrag erfassen"), onPress: addEntry }} />
    </div>
  );
}
