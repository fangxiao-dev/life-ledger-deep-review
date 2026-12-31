// The capture panel of the app: which section is open, what the money form's draft session holds, and what follows a
// saved entry. It stays mounted, so a write that is still under way survives closing the panel.
import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "react-aria-components";
import { isoDate } from "../../../core/model.js";
import { MOTION, haptic } from "../../kit/motion.js";
import { useLang } from "../../kit/T.jsx";
import { dataRevision, readData, useData } from "../../data-store.js";
import { showToast } from "../../toast-store.js";
import { setCaptureOpener } from "../../capture-entry.js";
import { pageState } from "../../page.js";
import { switchToView } from "../../boot.js";
import { goToToday } from "../../page-events.js";
import { setDailyToolPage } from "../../views/DailyToolCard.jsx";
import { renderLedger } from "../../journal.js";
import { setViewMonth } from "../../ledger-ui.jsx";
import { CURRENCIES, render as paintMoney } from "../../money-ui.js";
import { createDraftSession, viewOf } from "../draft-session.js";
import { drafts } from "../drafts.js";
import { submit } from "../submit.js";
import { clipboardText } from "../native.js";
import { CaptureSheet } from "./CaptureSheet.jsx";
import { recentCategoryIds } from "./categories.js";
import { pushBack } from "./behind.js";
import { afterEntry } from "./after-entry.js";
import { moneyRules, viewValue } from "./money-draft.js";
import { cachedRate, saveEntry } from "./money-submit.js";
import { moneyText } from "./money-text.js";

const L = () => globalThis.LifeLedgerLedger;
const today = () => isoDate(new Date());
const words = () => moneyText[pageState.currentLang] || moneyText.en;
const normalized = ledger => L().normalize(ledger || L().emptyLedger(), { lang: pageState.currentLang });

// The ledger as the form reads it. Completing it takes the whole record, so that is done once per stored one, not per
// key. Default categories not stored yet get their ids once, also over a write that fails and is taken back: what the
// form shows is what gets written.
let read = {}, made = {};
function shownLedger() {
  const stored = readData().ledger, revision = dataRevision(), lang = pageState.currentLang;
  if (read.lang === lang) {
    if (read.stored === stored && read.revision === revision) return read.ledger;
    // What was read is now the stored one (keepCategories): complete already.
    if (stored === read.ledger && read.stored !== stored) {
      read = { ...read, stored, revision };
      return stored;
    }
  }
  let ledger = normalized(stored);
  if (ledger.categories.length !== (stored?.categories?.length || 0)) {
    const kept = (stored?.categories || []).map(category => category.id).join();
    if (made.kept !== kept) made = { kept, categories: ledger.categories };
    ledger = { ...ledger, categories: made.categories };
  }
  read = { stored, revision, lang, ledger };
  return ledger;
}

// A draft names categories by id and the default ones get theirs when first made, so they are kept before one is used.
function keepCategories() {
  if (shownLedger().categories.length !== (readData().ledger?.categories?.length || 0)) {
    void submit("money-setup", data => { data.ledger = shownLedger(); });
  }
}

// After an entry: repair old imports, post the fixed items due, then repaint what the old pages paint by hand.
async function followUp(month) {
  const result = await afterEntry({ submit, loadMoney: window.LifeLedgerLoadMoney, today: today(), lang: pageState.currentLang });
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

// A closed panel is not drawn again, so it does not read the ledger on every change.
const Panel = memo(function Panel({ session, draft, open, lang, segment, onSegment, onClose }) {
  const t = moneyText[lang] || moneyText.en;
  // Nothing is drawn, and the ledger not read, while the panel still waits for its draft.
  const ledger = draft.row && viewOf(draft).shown ? shownLedger() : null;
  const recentIds = useMemo(() => ledger && recentCategoryIds(ledger), [ledger]);
  if (!ledger) return null;
  const view = viewOf(draft);
  const { defaultCurrency, perEntryCurrency } = ledger.settings;
  const value = viewValue(draft.row, ledger, today());
  return (
    <CaptureSheet open={open} onOpenChange={next => { if (!next) onClose(); }} lang={lang}
      segment={segment} locked={view.locked} onSegment={onSegment} onFocusTimer={() => { onClose(); openFocus(); }}
      value={value} onChange={(next, patch) => session.change(patch)} onSubmit={session.save} onError={session.fail} error={draft.error || ""}
      saving={view.saving} reading={view.reading} unread={view.unread ? { onRetry: session.retry, onDirect: session.direct } : null} direct={view.direct}
      draftRestored={draft.restored} today={today()} categories={ledger.categories} recentIds={recentIds}
      accounts={ledger.accounts.filter(account => !account.archived).map(account => ({ id: account.id, label: account.name }))}
      currencies={perEntryCurrency ? CURRENCIES : null} baseCurrency={defaultCurrency}
      rate={value.currency === defaultCurrency ? null : cachedRate(ledger, value.currency, value.date)}
      learnKey={L().merchantKey(value.note)} readClipboard={clipboardText}>
      <div className="ll-capture-mood">
        <p>{t.moodHint}</p>
        <Button className="kit-action kit-action-confirm" onPress={() => { onClose(); openMood(); }}>{t.openMood}</Button>
      </div>
    </CaptureSheet>
  );
}, (before, after) => !before.open && !after.open);

export function CaptureHost() {
  useData();
  const lang = useLang();
  const [panel, setPanel] = useState({ open: false, segment: "money", behind: false });
  const open = useRef(false); // for the callbacks below, which outlive a render
  open.current = panel.open;

  const [session] = useState(() => createDraftSession({
    form: "money",
    store: drafts,
    rules: moneyRules({
      ledger: shownLedger,
      today,
      newId: () => L().createId(),
      commit: (value, recordId) => saveEntry({ submit, ledger: shownLedger(), value, recordId, today: today(), lang: pageState.currentLang }),
    }),
    on: {
      writeFailed: () => showToast(words().draftFailed),
      failed: error => { if (!open.current) showToast(words().error[error]); },
      saved: row => {
        setPanel(current => ({ ...current, open: false }));
        haptic(MOTION.keypad.haptic.commit);
        showToast(words().saved);
        void followUp(row.date.slice(0, 7));
      },
    },
  }));
  const draft = useSyncExternalStore(session.subscribe, session.getState);
  const close = () => {
    setPanel(current => ({ ...current, open: false }));
    session.close();
  };

  useLayoutEffect(() => {
    // date: the day Today shows, when opened from its spending card. It starts a new draft, never on a day to come.
    setCaptureOpener((segment = "money", { date, behind = false } = {}) => {
      if (open.current) return;
      const saving = session.getState().phase === "saving";
      try {
        session.open(date && date < today() ? date : undefined);
        // A write under way: back to its section, whatever was asked for.
        setPanel({ open: true, segment: saving ? "money" : segment, behind });
      } catch (error) {
        console.error("Life Ledger: the entry panel did not open", error);
        showToast(words().openFailed);
      }
    });
    return () => setCaptureOpener(null);
  }, [session]);
  const shown = panel.open && viewOf(draft).shown;
  // Once the panel is on screen: the write copies the whole record.
  useEffect(() => {
    if (!shown) return undefined;
    const frame = requestAnimationFrame(() => setTimeout(keepCategories));
    return () => cancelAnimationFrame(frame);
  }, [shown]);
  useLayoutEffect(() => (shown && panel.behind ? pushBack() : undefined), [shown, panel.behind]);

  return <Panel session={session} draft={draft} open={panel.open} lang={lang} segment={panel.segment}
    onSegment={segment => setPanel(current => ({ ...current, segment }))} onClose={close} />;
}
