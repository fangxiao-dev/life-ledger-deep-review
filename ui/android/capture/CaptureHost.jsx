// The capture panel of the app: the money form over the real records. It stays mounted, so a write that is still
// under way survives closing the panel.
import React, { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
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
import { draftKey, readDraft, removeDraft, writeDraft } from "../drafts.js";
import { blankValue, draftRecord, openDraft } from "./money-draft.js";
import { cachedRate, saveEntry, withGuess } from "./money-submit.js";
import { moneyText } from "./money-text.js";

// After this long without an answer the panel says it is still saving. Nothing is taken back and nothing times out.
const SLOW_MS = 1000;
// How long opening waits for the stored draft before it shows an empty form; the read is still waited for.
const READ_MS = 1500;
const L = () => globalThis.LifeLedgerLedger;
const today = () => isoDate(new Date());

// The ledger with its default categories, and kept: their ids are made on the spot and a draft refers to them.
function keptLedger(lang) {
  const data = readData();
  const had = data.ledger?.categories?.length || 0;
  data.ledger = L().normalize(data.ledger || L().emptyLedger(), { lang });
  // Saved once the panel is on screen: the write copies the whole record.
  if (data.ledger.categories.length !== had) requestAnimationFrame(() => setTimeout(() => void submit("money-setup", () => {})));
  return data.ledger;
}

// {record}, {unread: true} when the read failed, or {reading} when it has not answered in time.
async function readInTime() {
  const reading = readDraft("money");
  const late = Symbol();
  let timer;
  try {
    const first = await Promise.race([reading, new Promise(resolve => { timer = setTimeout(resolve, READ_MS, late); })]);
    return first === late ? { reading } : { record: first };
  } catch {
    return { unread: true };
  } finally {
    clearTimeout(timer);
  }
}

// The panel waits for the draft, so that it does not show an empty form and then jump.
// asked: the day Today shows, when the panel is opened from its spending card. It starts a new draft (never a day to
// come); a draft already there keeps its own date.
async function readForm(lang, asked) {
  const { record, unread, reading } = await readInTime();
  const ledger = keptLedger(lang);
  const now = today();
  const form = openDraft(record, { ledger, today: now, newId: L().createId });
  if (!form.restored && asked && asked < now) form.value.date = asked;
  return { ...form, blank: blankValue(ledger, now), unread, reading };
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
  const opening = useRef(false);
  const view = useRef(null); // the ledger the open panel shows; a closed panel does not read it again
  const open = useRef(false);
  open.current = panel.open;
  // Since this opening: its number, whether the user has changed anything, and whether a stored draft may be there
  // that the form has not shown. Such a draft is only replaced by something written, never removed for a blank form.
  const reading = useRef(0);
  const touched = useRef(false);
  const unseen = useRef(false);

  // The read that did not answer in time has answered. What the user entered meanwhile wins.
  const arrived = (number, record, opened) => {
    if (number !== reading.current) return; // opened again since, which read it anew
    const late = openDraft(record, { ledger: keptLedger(lang), today: today(), newId: () => opened.recordId });
    if (!late.restored) { unseen.current = false; return; }
    if (touched.current) { showToast(t.draftTooLate); return; }
    if (!open.current) return; // nothing lost: the next opening reads it
    unseen.current = false;
    // At once: a key pressed in between must meet the filled form.
    flushSync(() => setForm({ ...late, blank: opened.blank }));
    showToast(t.draftLate);
  };

  const show = useRef(null);
  show.current = async (segment = "money", { date, behind = false } = {}) => {
    if (open.current || opening.current) return;
    // A write under way keeps its form: reading the draft now would take its entry for one already on disk.
    if (!busy.current) {
      opening.current = true;
      const next = await readForm(lang, date);
      opening.current = false;
      setForm(next);
      setError("");
      const number = ++reading.current;
      touched.current = false;
      unseen.current = Boolean(next.unread || next.reading);
      if (next.unread) showToast(t.draftUnread);
      next.reading?.then(record => arrived(number, record, next), () => showToast(t.draftUnread));
    }
    setPanel({ open: true, segment, behind });
  };
  useLayoutEffect(() => {
    localStorage.removeItem(draftKey("money")); // where test builds kept it; never released
    setCaptureOpener((segment, options) => void show.current(segment, options));
    return () => setCaptureOpener(null);
  }, []);
  useLayoutEffect(() => (panel.open && panel.behind ? pushBack() : undefined), [panel.open, panel.behind]);

  if (form && panel.open) {
    const ledger = L().normalize(readData().ledger, { lang });
    view.current = { ledger, recentIds: recentCategoryIds(ledger) };
  }
  if (!view.current) return null;
  const close = () => setPanel(current => ({ ...current, open: false }));
  const { ledger, recentIds } = view.current; // kept while the panel leaves
  const { defaultCurrency, perEntryCurrency } = ledger.settings;
  const { value } = form;

  const change = next => {
    const moved = next.note !== value.note || next.kind !== value.kind;
    const guessed = moved ? withGuess(next, ledger) : next;
    setForm({ ...form, value: guessed });
    setError("");
    touched.current = true;
    const record = draftRecord(guessed, form.recordId, form.blank);
    if (record) unseen.current = false;
    else if (unseen.current) return;
    void (record ? writeDraft("money", record) : removeDraft("money")).then(stored => { if (!stored) showToast(t.draftFailed); });
  };

  const save = async () => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    const slow = setTimeout(() => setSaving("slow"), SLOW_MS);
    let result = { ok: false, error: "save" };
    try {
      result = await saveEntry({ submit, ledger: keptLedger(lang), value, recordId: form.recordId, today: today(), lang });
      // Gone before a new draft can be begun; only this entry's draft.
      if (result.ok) await removeDraft("money", form.recordId);
    } catch (error) {
      console.error("Life Ledger: the entry was not saved", error);
    } finally {
      // Whatever happens, the panel must not stay "saving".
      clearTimeout(slow);
      busy.current = false;
      setSaving(false);
    }
    if (!result.ok) {
      setError(result.error);
      if (!open.current) showToast(t.error[result.error]);
      return;
    }
    haptic(MOTION.keypad.haptic.commit);
    close();
    showToast(t.saved);
    await followUp(value.date.slice(0, 7), lang);
  };

  return (
    <CaptureSheet open={panel.open} onOpenChange={next => { if (!next) close(); }} lang={lang}
      segment={panel.segment} onSegment={segment => setPanel(current => ({ ...current, segment }))} onFocusTimer={() => { close(); openFocus(); }}
      value={value} onChange={change} onSubmit={save} onError={setError} error={error} saving={saving} draftRestored={form.restored}
      today={today()} categories={ledger.categories} recentIds={recentIds}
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
