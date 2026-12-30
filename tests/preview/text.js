// Placeholder copy for the preview only; product strings belong to core/i18n.js when screens are wired.
export const text = {
  zh: {
    locale: "zh-CN", decimal: ".", badge: "仅预览", page: "组件页", pending: "待 #110",
    card: "卡片", cardTitle: "卡片标题", cardPress: "整卡可点", body: "占位内容 12.34", row: "列表行", item: "条目",
    meta: "说明", pill: "胶囊", habit: "习惯", disabled: "不可用", key: "键盘键与计算器键盘", tabbar: "底栏",
    add: "快速记录", nav: ["今日", "记账", "时间轴", "习惯"], navLabel: "主导航",
    sheet: "底部面板", openSheet: "打开面板", close: "关闭", backspace: "退格", plus: "加", minus: "减", save: "记一笔",
    confirm: "确认对话框", openConfirm: "打开确认框", confirmTitle: "删除条目 1？", confirmBody: "此处是占位正文。",
    ok: "删除", cancel: "取消", presses: "已按", motion: "动效",
  },
  en: {
    locale: "en", decimal: ".", badge: "Preview only", page: "Components", pending: "Pending #110",
    card: "Card", cardTitle: "Card title", cardPress: "Whole card is pressable", body: "Placeholder 12.34", row: "List row", item: "Item",
    meta: "Note", pill: "Pill", habit: "Habit", disabled: "Disabled", key: "Keys and calculator keypad", tabbar: "Bottom bar",
    add: "Quick capture", nav: ["Today", "Money", "History", "Habits"], navLabel: "Main navigation",
    sheet: "Bottom sheet", openSheet: "Open sheet", close: "Close", backspace: "Delete digit", plus: "Plus", minus: "Minus", save: "Add",
    confirm: "Confirm dialog", openConfirm: "Open confirm dialog", confirmTitle: "Delete item 1?", confirmBody: "Placeholder body text.",
    ok: "Delete", cancel: "Cancel", presses: "Pressed", motion: "Motion",
  },
  de: {
    locale: "de", decimal: ",", badge: "Nur Vorschau", page: "Komponenten", pending: "Offen: #110",
    card: "Karte", cardTitle: "Kartentitel", cardPress: "Ganze Karte antippbar", body: "Platzhalter 12,34", row: "Listenzeile", item: "Eintrag",
    meta: "Hinweis", pill: "Kapsel", habit: "Gewohnheit", disabled: "Deaktiviert", key: "Tasten und Rechentastatur", tabbar: "Untere Leiste",
    add: "Schnell erfassen", nav: ["Heute", "Geld", "Verlauf", "Routine"], navLabel: "Hauptnavigation",
    sheet: "Unteres Blatt", openSheet: "Blatt öffnen", close: "Schließen", backspace: "Zeichen löschen", plus: "Plus", minus: "Minus", save: "Buchen",
    confirm: "Bestätigungsdialog", openConfirm: "Dialog öffnen", confirmTitle: "Eintrag 1 löschen?", confirmBody: "Hier steht ein Platzhaltertext.",
    ok: "Löschen", cancel: "Abbrechen", presses: "Gedrückt", motion: "Bewegung",
  },
};
// Where the kit uses the nearest existing variable instead of the approved Android value (value → variable).
export const pending = [
  "--surface #F5F6F8 → --paper",
  "--card #FFFFFF → --ll-surface-float",
  "--container / --container-hi → --paper-deep",
  "--ink #181C1A → --ink; --ink-2 #5B625E → --muted",
  "--brand-ink #1E2723 → --ink",
  "--primary / --nav-pill-fg → --sage / --sage-dark",
  "--primary-soft / --nav-pill-bg → --sage-light",
  "--outline → --line",
  "--fab-bg gradient → --amber; --fab-fg → --paper (--ink turns light in the dark theme)",
  "contrast of the + icon: light 3.7:1 (below the 4.5:1 of the design spec), dark 9.9:1",
  "--coral #C85A3F → --coral (#b86b3d)",
  "--shadow-bubble / --shadow-key / sheet / FAB shadows → --desk-shadow (body[data-active-view] only)",
  "radius 18 / 21 / 28 px → --radius-2xl (14px)",
  "spacing 5–11 / 14 / 18 px → --space-1…6",
  "scrim → color-mix(--ink 50%)",
  "Plus Jakarta Sans → --font-body",
];
