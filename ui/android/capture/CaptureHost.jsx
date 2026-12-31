// The capture panel of the app: the money form over the real records. It stays mounted, so a write that is still
// under way survives closing the panel.
import React, { useLayoutEffect, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { isoDate } from "../../../core/model.js";
import { MOTION, haptic } from "../../kit/motion.js";
import { useLang } from "../../kit/T.jsx";
import { readData, useData } from "../../data-store.js";
import { showToast } from "../../toast-store.js";
import { setCaptureOpener } from "../../capture-entry.js";
import { switchToView } from "../../boot.js";
import { goToToday } from "../../page-events.js";
import { setDailyToolPage } from "../../views/DailyToolCard.jsx";
import { renderLedger } from "../../journal.js";
import { setViewMonth } from "../../ledger-ui.jsx";
import { CURRENCIES, render as paintMoney } from "../../money-ui.js";
import { submit } from "../submit.js";
import { clipboardText } from "../native.js";
import { CaptureSheet } from "./CaptureSheet.jsx";
import { recentCategoryIds } from "./categories.js";
import { pushBack } from "./behind.js";
import { afterEntry } from "./after-entry.js";
import { blankValue, clearDraft, openDraft, readDraft, writeDraft } from "./money-draft.js";
import { cachedRate, saveEntry, withGuess } from "./money-submit.js";
import { moneyText } from "./money-text.js";

// After this long without an answer the panel says it is still saving. Nothing is taken back and nothing times out.
const SLOW_MS = 1000;
const L = () => globalThis.LifeLedgerLedger;
const today = () => isoDate(new Date());

// The ledger with its default categories, and kept: their ids are made on the spot and a draft refers to them.
function keptLedger(lang) {
  const data = readData();
  const had = data.ledger?.categories?.length || 0;
  data.ledger = L().normalize(data.ledger || L().emptyLedger(), { lang });
  if (data.ledger.categories.length !== had) void submit("money-setup", () => {});
  return data.ledger;
}

// asked: the day Today shows, when the panel is opened from its spending card. It starts a new draft (never a day to
// come); a draft already there keeps its own date.
function readForm(lang, asked) {
  const ledger = keptLedger(lang);
  const now = today();
  const form = openDraft(readDraft(), { ledger, today: now, newId: L().createId });
  if (!form.restored && asked && asked < now) form.value.date = asked;
  return { ...form, blank: blankValue(ledger, now) };
}

// After an entry: repair old imports, post the fixed items due, then repaint what the old pages paint by hand.
async function followUp(month, lang) {
  const result = await afterEntry({ submit, loadMoney: window.LifeLedgerLoadMoney, today: today(), lang });
  window.LifeLedgerTodayWidgets?.render?.();
  setViewMonth(month);
  if (document.body.dataset.activeView !== "ledger") return;
  // renderLedger posts before it repairs, so it only runs once both are done; otherwise the page is just repainted.
  if (result.ok) renderLedger(); else paintMoney();
}

// The old focus feature: the focus page of the card on Today, or its dialog when the user removed that card.
function openFocus() {
  switchToView("today");
  requestAnimationFrame(() => {
    setDailyToolPage("focus");
    const card = document.querySelector('#todayView [data-card="focus"]:not([hidden]), #todayView [data-card="tools"]:not([hidden])');
    if (card) card.scrollIntoView({ block: "center" });
    else document.querySelector("#openFocusTimer")?.click();
  });
}

// Until TKT-31 fills the mood section, it points to Today's mood card.
function openMood() {
  switchToView("today");
  goToToday();
  requestAnimationFrame(() => document.querySelector("#todayView .mood-card")?.scrollIntoView({ block: "center" }));
}

export function CaptureHost() {
  useData();
  const lang = useLang();
  const t = moneyText[lang] || moneyText.en;
  const [panel, setPanel] = useState({ open: false, segment: "money" });
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false); // false | true | "slow"
  const busy = useRef(false); // set at once: two taps arrive before the next render
  const open = useRef(false);
  open.current = panel.open;

  const show = useRef(null);
  show.current = (segment = "money", { date, behind = false } = {}) => {
    if (open.current) return;
    // A write under way keeps its form: reading the draft now would take its entry for one already on disk.
    if (!busy.current) { setForm(readForm(lang, date)); setError(""); }
    setPanel({ open: true, segment, behind });
  };
  useLayoutEffect(() => {
    setCaptureOpener((segment, options) => show.current(segment, options));
    return () => setCaptureOpener(null);
  }, []);
  useLayoutEffect(() => (panel.open && panel.behind ? pushBack() : undefined), [panel.open, panel.behind]);

  if (!form) return null;
  const close = () => setPanel(current => ({ ...current, open: false }));
  const ledger = L().normalize(readData().ledger, { lang });
  const { defaultCurrency, perEntryCurrency } = ledger.settings;
  const { value } = form;

  const change = next => {
    const moved = next.note !== value.note || next.kind !== value.kind;
    const guessed = moved ? withGuess(next, ledger) : next;
    setForm({ ...form, value: guessed });
    setError("");
    if (!writeDraft(guessed, form.recordId, form.blank)) showToast(t.draftFailed);
  };

  const save = async () => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    const slow = setTimeout(() => setSaving("slow"), SLOW_MS);
    const result = await saveEntry({ submit, ledger: keptLedger(lang), value, recordId: form.recordId, today: today(), lang });
    clearTimeout(slow);
    busy.current = false;
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      if (!open.current) showToast(t.error[result.error]);
      return;
    }
    haptic(MOTION.keypad.haptic.commit);
    clearDraft();
    close();
    showToast(t.saved);
    await followUp(value.date.slice(0, 7), lang);
  };

  return (
    <CaptureSheet open={panel.open} onOpenChange={next => { if (!next) close(); }} lang={lang}
      segment={panel.segment} onSegment={segment => setPanel(current => ({ ...current, segment }))} onFocusTimer={() => { close(); openFocus(); }}
      value={value} onChange={change} onSubmit={save} onError={setError} error={error} saving={saving} draftRestored={form.restored}
      today={today()} categories={ledger.categories} recentIds={recentCategoryIds(ledger)}
      accounts={ledger.accounts.filter(account => !account.archived).map(account => ({ id: account.id, label: account.name }))}
      currencies={perEntryCurrency ? CURRENCIES : null} baseCurrency={defaultCurrency}
      rate={value.currency === defaultCurrency ? null : cachedRate(ledger, value.currency, value.date)}
      learnKey={L().merchantKey(value.note)} readClipboard={clipboardText}>
      <div className="ll-capture-mood">
        <p>{t.moodHint}</p>
        <Button className="kit-action kit-action-confirm" onPress={() => { close(); openMood(); }}>{t.openMood}</Button>
      </div>
    </CaptureSheet>
  );
}
