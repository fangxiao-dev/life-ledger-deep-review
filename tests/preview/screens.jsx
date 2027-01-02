// The registry of previewable screens: add one entry per screen. Every entry except the components page
// renders exactly one screen component exported by ui/.
import React, { useState } from "react";
import { WelcomeIntro, WelcomeStart } from "../../ui/android/Welcome.jsx";
import { Pill } from "../../ui/kit/Pill.jsx";
import { CaptureSheet } from "../../ui/android/capture/CaptureSheet.jsx";
import { viewValue } from "../../ui/android/capture/money-draft.js";
import { ComponentsPage } from "./ComponentsPage.jsx";
import { moodScreens } from "./mood-screens.jsx";

// Placeholder state of the money form; ?state= picks one and opens the panel. Nothing is saved.
const TODAY = "2026-11-25";
const NOTE = { zh: "备注 1", en: "Note 1", de: "Notiz 1" };
const STATES = {
  blank: {},
  design: { value: { expression: "4.80+7.70", categorySlug: "dining", note: true } },
  calc: { value: { expression: "12.5+3" } },
  category: { value: { expression: "12.34", categorySlug: "groceries", catTouched: true } },
  foreign: { value: { expression: "12.34", currency: "USD", categorySlug: "travel" } },
  norate: { value: { expression: "12.34", currency: "CHF" }, error: "rate" },
  longnote: { value: { expression: "1234567.89", categorySlug: "other", longNote: true } },
  error: { value: { expression: "5-7" }, error: "amount" },
  saving: { value: { expression: "12.34", categorySlug: "dining", note: true }, saving: "slow" },
  draft: { value: { expression: "12.34", date: "2026-11-24", note: true }, draftRestored: true },
  income: { value: { expression: "1234", kind: "income", categorySlug: "salary" } },
  extras: { value: { expression: "12.34", currency: "USD", rate: "0.91", categorySlug: "dining", catTouched: true, note: true }, accounts: 2 },
  accounts: { accounts: 2 },
  reading: { reading: true },
  unread: { unread: true },
  // Read back through the real draft reader: an expression with a decimal too many.
  stale: { stored: { expression: "1.239+2.5" }, draftRestored: true },
};

function seed(lang, name) {
  const book = globalThis.LifeLedgerLedger.normalize(null, { lang });
  const idOf = slug => book.categories.find(item => item.defaultSlug === slug)?.id || "";
  const { categorySlug, note, longNote, ...given } = STATES[name]?.value || {};
  const value = {
    expression: "", kind: "expense", kindTouched: false, catTouched: false, accountId: "a1", currency: "EUR", date: TODAY, rate: "", learn: false, ...given,
    categoryId: idOf(categorySlug),
    note: longNote ? `${NOTE[lang]} `.repeat(30).trim() : note ? NOTE[lang] : "",
  };
  const recentIds = ["dining", "transport", "groceries", "housing", "health"].map(idOf);
  const stored = STATES[name]?.stored;
  const restored = stored && viewValue({ date: TODAY, values: stored }, book, TODAY);
  return { categories: book.categories, recentIds, value: restored || value };
}

function CapturePreview({ t }) {
  const lang = t.locale.slice(0, 2);
  const query = new URLSearchParams(location.search);
  const name = query.get("state");
  const preset = STATES[name] || {};
  const [{ categories, recentIds, value: first }] = useState(() => seed(lang, name));
  const [value, setValue] = useState(first);
  const [open, setOpen] = useState(Boolean(name));
  const [error, setError] = useState(preset.error || "");
  const [segment, setSegment] = useState("money");
  const [submits, setSubmits] = useState(0); // for the browser test
  const account = { zh: "账户", en: "Account", de: "Konto" }[lang];
  const accounts = Array.from({ length: preset.accounts || 1 }, (_, i) => ({ id: `a${i + 1}`, label: `${account} ${i + 1}` }));
  // The preview's "save" only clears the amount on this page.
  const submit = () => {
    setSubmits(count => count + 1);
    const amount = value.expression.replace(/[.+-]$/, "");
    if (!amount || /^0(\.0*)?$/.test(amount)) { setError("amount"); return; }
    setError("");
    setValue({ ...value, expression: "" });
  };
  return (
    <main className="preview-page" data-submits={submits}>
      <Pill onPress={() => setOpen(true)}>{t.openSheet}</Pill>
      <CaptureSheet open={open} onOpenChange={setOpen} segment={segment} onSegment={setSegment} onFocusTimer={() => setOpen(false)} lang={lang}
        value={value} onChange={(next, patch) => {
          setError("");
          // What the draft rules work out in the app: a category or a side the user chose counts as chosen.
          const chosen = "categoryId" in patch ? { catTouched: Boolean(patch.categoryId) } : {};
          setValue({ ...next, date: next.date || TODAY, ...chosen, ...("kind" in patch ? { kindTouched: true } : {}) });
        }} onSubmit={submit} onError={setError} today={TODAY}
        readClipboard={() => Promise.resolve("12,50")}
        categories={categories} recentIds={recentIds} accounts={accounts} currencies={["EUR", "CNY", "USD", "GBP", "CHF", "JPY"]} baseCurrency="EUR"
        rate={value.currency === "USD" ? { rate: 0.92, rateDate: "2026-11-24", source: "estimate" } : null}
        learnKey={globalThis.LifeLedgerLedger.merchantKey(value.note)} error={error} saving={preset.saving}
        draftRestored={preset.draftRestored} reading={preset.reading} locked={preset.reading || preset.unread}
        unread={preset.unread ? { onRetry: () => {}, onDirect: () => {} } : null}
        mood={{ value: { date: TODAY, mood: "", reason: "", completed: [], note: "", photos: [] }, today: TODAY, habits: [], onChange() {} }} />
    </main>
  );
}

export const screens = [
  { id: "components", render: props => <ComponentsPage {...props} /> },
  // Screens 01 and 02: the buttons do nothing here.
  { id: "welcome-1", render: ({ t }) => <WelcomeIntro lang={t.locale.slice(0, 2)} /> },
  { id: "welcome-2", render: ({ t }) => <WelcomeStart lang={t.locale.slice(0, 2)} /> },
  { id: "capture", render: props => <CapturePreview {...props} /> },
  ...moodScreens,
];
