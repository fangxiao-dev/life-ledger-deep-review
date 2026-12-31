// Copy of the money part of the capture panel.
export const moneyText = {
  zh: {
    locale: "zh-CN", title: "记一笔", close: "关闭", kind: "收支", expense: "支出", income: "收入", expression: "算式",
    backspace: "退格", plus: "加", minus: "减", save: "记一笔", saving: "仍在保存", auto: "自动归类", choose: "选择类别",
    category: "类别", date: "日期", account: "账户", currency: "币种", note: "备注", noteHint: "写点什么（选填）",
    manualRate: "手动汇率", noRate: "没有可用汇率，请手动填写。", cached: "缓存", manual: "手动", estimate: "估算",
    draftDate: date => `沿用草稿日期 ${date}`, toToday: "改为今天", more: "更多", options: "记账选项", remember: "记住类别", search: "搜索类别", recent: "最近", ungrouped: "其他", noMatch: "没有匹配的类别",
    learn: (key, name) => `以后「${key}」都归为 ${name}`, prevMonth: "上个月", nextMonth: "下个月",
    error: { amount: "请输入大于 0 的金额。", date: "日期不能晚于今天。", category: "请选择类别。", rate: "没有汇率，请手动填写汇率。", save: "没有存上，内容还在，请重试。" },
    segments: { mood: "心情与习惯", money: "记一笔 €", focus: "专注计时" }, segmentLabel: "记录类型",
  },
  en: {
    locale: "en", title: "Add entry", close: "Close", kind: "Type", expense: "Expense", income: "Income", expression: "Sum",
    backspace: "Delete digit", plus: "Plus", minus: "Minus", save: "Add", saving: "Still saving", auto: "Auto", choose: "Choose category",
    category: "Category", date: "Date", account: "Account", currency: "Currency", note: "Note", noteHint: "Add a note (optional)",
    manualRate: "Manual rate", noRate: "No rate available. Enter one.", cached: "cached", manual: "manual", estimate: "estimate",
    draftDate: date => `Draft date: ${date}`, toToday: "Use today", more: "More", options: "Entry options", remember: "Remember", search: "Search categories", recent: "Recent", ungrouped: "Other", noMatch: "No matching category",
    learn: (key, name) => `Always use ${name} for “${key}”`, prevMonth: "Previous month", nextMonth: "Next month",
    error: { amount: "Enter an amount above 0.", date: "The date can't be after today.", category: "Pick a category.", rate: "No rate. Enter one.", save: "Not saved. Your input is kept; try again." },
    segments: { mood: "Mood & habits", money: "Entry €", focus: "Focus" }, segmentLabel: "What to record",
  },
  de: {
    locale: "de", title: "Neuer Eintrag", close: "Schließen", kind: "Art", expense: "Ausgabe", income: "Einnahme", expression: "Rechnung",
    backspace: "Zeichen löschen", plus: "Plus", minus: "Minus", save: "Buchen", saving: "Speichert noch", auto: "Auto", choose: "Kategorie wählen",
    category: "Kategorie", date: "Datum", account: "Konto", currency: "Währung", note: "Notiz", noteHint: "Notiz (optional)",
    manualRate: "Kurs manuell", noRate: "Kein Kurs verfügbar. Bitte eintragen.", cached: "gespeichert", manual: "manuell", estimate: "Schätzung",
    draftDate: date => `Datum aus dem Entwurf: ${date}`, toToday: "Heute nehmen", more: "Mehr", options: "Optionen", remember: "Merken", search: "Kategorie suchen", recent: "Zuletzt", ungrouped: "Weitere", noMatch: "Keine passende Kategorie",
    learn: (key, name) => `„${key}“ immer als ${name}`, prevMonth: "Vormonat", nextMonth: "Nächster Monat",
    error: { amount: "Bitte einen Betrag über 0 eingeben.", date: "Das Datum darf nicht nach heute liegen.", category: "Bitte eine Kategorie wählen.", rate: "Kein Kurs. Bitte eintragen.", save: "Nicht gespeichert. Eingaben bleiben; erneut versuchen." },
    segments: { mood: "Stimmung", money: "Buchung €", focus: "Fokus" }, segmentLabel: "Was erfassen",
  },
};
