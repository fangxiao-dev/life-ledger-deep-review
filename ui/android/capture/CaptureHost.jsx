// The capture panel of the app: which section is open, what the draft sessions of the mood and money sections hold, and
// what follows a saved entry. It stays mounted, so a write that is still under way survives closing the panel.
import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { activeHabitsOn, dailyHabitsOn, isoDate } from "../../../core/model.js";
import { MOTION, haptic } from "../../kit/motion.js";
import { useLang } from "../../kit/T.jsx";
import { dataRevision, readData, useData } from "../../data-store.js";
import { showToast } from "../../toast-store.js";
import { registerBackLayer } from "../../back-layers.js";
import { setCaptureOpener } from "../../capture-entry.js";
import { pageState } from "../../page.js";
import { switchToView } from "../../boot.js";
import { renderAll } from "../../page-render.js";
import { photosChanged, renderToday } from "../../today-actions.js";
import { photoText } from "../../photo-memories.js";
import { renderCalendar } from "../../calendar-review.js";
import { displayHabitName, iconKey } from "../../page-language.js";
import { drawerIsOpen, renderDrawer } from "../../views/DayDrawer.jsx";
import { setDailyToolPage } from "../../views/DailyToolCard.jsx";
import { renderLedger } from "../../journal.js";
import { setViewMonth } from "../../ledger-ui.jsx";
import { CURRENCIES, render as paintMoney } from "../../money-ui.js";
import { createDraftSession, viewOf } from "../draft-session.js";
import { drafts } from "../drafts.js";
import { submit } from "../submit.js";
import { clipboardText } from "../native.js";
import { CaptureSheet } from "./CaptureSheet.jsx";
import { DatePicker } from "./Pickers.jsx";
import { recentCategoryIds } from "./categories.js";
import { pushBack } from "./behind.js";
import { afterEntry } from "./after-entry.js";
import { moneyRules, viewValue } from "./money-draft.js";
import { cachedRate, completeLedger, keepLedger, saveEntry } from "./money-submit.js";
import { moneyText } from "./money-text.js";
import { compare, moodRules } from "./mood-draft.js";
import { saveDay } from "./mood-submit.js";
import { createMoodPhoto } from "./mood-photo.js";
import { moodText } from "./mood-text.js";

const L = () => globalThis.LifeLedgerLedger;
const today = () => isoDate(new Date());
const words = () => moneyText[pageState.currentLang] || moneyText.en;
const moodWords = () => moodText[pageState.currentLang] || moodText.en;
const any = object => Object.keys(object).length > 0;

// The ledger as the form reads it. Completing it takes the whole record, so that is done once per stored one, not per key.
let read = {};
function shownLedger() {
  const stored = readData().ledger, revision = dataRevision(), lang = pageState.currentLang;
  if (read.stored !== stored || read.revision !== revision || read.lang !== lang) {
    read = { stored, revision, lang, ledger: completeLedger(stored, lang) };
  }
  return read.ledger;
}

// A draft names categories by id and the default ones get theirs when first made, so they are kept before one is used.
function keepCategories() {
  if (shownLedger().categories.length !== (readData().ledger?.categories?.length || 0)) {
    void keepLedger({ submit, lang: pageState.currentLang });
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

// After the day was written: what the old pages paint by hand. Over the Money page only Today and the calendar:
// renderAll would run the money renderer too, which posts fixed items before old imports are repaired (see followUp).
function repaintDay() {
  if (document.body.dataset.activeView === "ledger") { renderToday(); renderCalendar(); } else renderAll();
  if (drawerIsOpen()) renderDrawer();
}

function openFailed(error) {
  console.error("Life Ledger: the entry panel did not open", error);
  showToast(words().openFailed);
}

// The day's photos changed by the panel: what shows them elsewhere.
async function refreshPhotos(photos, date) {
  photosChanged({ date, photos: await photos.list(date).catch(() => undefined) });
}

// The texts of ui/photo-memories.js for what can go wrong with a photo.
const PHOTO_ERRORS = {
  PHOTO_FORMAT_UNSUPPORTED: "format", PHOTO_HEIC_UNSUPPORTED: "heic", PHOTO_PROCESSING_FAILED: "processingFailed",
  PHOTO_SOURCE_TOO_LARGE: "sourceLarge", PHOTO_TOO_LARGE: "outputLarge", PHOTO_DAY_LIMIT: "dayLimit", PHOTO_LOCAL_FULL: "localFull",
};
const photoProblem = code => (code === "removal" ? moodWords().photoKept : photoText(PHOTO_ERRORS[code] || "generic"));

async function addPhoto({ session, photos }, file) {
  const backupId = await photos.add(file);
  if (!backupId) return;
  if (session.getState().phase === "editing") session.change({ photo: { backupId, savedOn: "" } });
  else photos.drop(backupId);
}

// A photo never stored just goes. A stored one leaves the library first, and the draft only once that worked.
async function removePhoto({ session, photos }) {
  const { backupId, savedOn } = session.getState().row.values.photo;
  if (!savedOn) {
    photos.drop(backupId);
    photos.dismiss();
    session.change({ photo: null });
    return;
  }
  if (!await photos.remove(backupId)) return;
  // Closed meanwhile: the next opening finds the photo gone.
  const now = session.getState();
  if (now.phase === "editing" && now.row.values.photo?.backupId === backupId) session.change({ photo: null });
  repaintDay();
  void refreshPhotos(photos, savedOn);
}

// One change of PhotoControl. Framing stays in memory until the photo is saved.
function changePhoto(section, { type, id, file, ...framing }) {
  if (type === "add") void addPhoto(section, file);
  else if (type === "remove") void removePhoto(section);
  else section.photos.frame(id, framing);
}

// The section on screen: after a switch, the one before stays until the draft of the new one is read.
const onScreen = ({ segment, from }, states) => (from && !viewOf(states[segment]).shown ? from : segment);

// MoodEntry's props from its draft, the record of the draft's day and the photo.
function moodProps(section, draft) {
  const { session, rules, photos } = section;
  const photo = photos.getState();
  const data = readData(), view = rules.view(draft.row), flags = viewOf(draft);
  const { write, habits, conflict } = compare(draft.row, data);
  const scored = dailyHabitsOn(data, view.date);
  const picture = view.photo && photos.picture(view.photo);
  const value = { date: view.date, mood: view.mood, reason: view.reason, completed: view.completed, note: view.note, photos: picture ? [picture] : [] };
  return {
    value, today: today(), swapped: view.swapped,
    habits: activeHabitsOn(data, view.date).map(habit => ({ id: habit.id, name: displayHabitName(habit), icon: iconKey(habit) })),
    progress: scored.length ? { done: scored.filter(habit => view.completed.includes(habit.id)).length, total: scored.length } : null,
    // The whole value is reported; the draft is told what differs. The only date change in it is "use today".
    onChange: next => {
      if (next.date !== value.date) photos.dismiss(); // a full day was the old date's
      session.change({
        ...Object.fromEntries(["mood", "reason", "note", "completed"].filter(key => next[key] !== value[key]).map(key => [key, next[key]])),
        ...(next.date !== value.date && { date: null }),
      });
    },
    changed: any(write) || any(habits) || any(conflict) || Boolean(view.photo), onSubmit: session.save,
    onPhoto: change => changePhoto(section, change), savedPhotos: photos.others(view.date, view.photo),
    photoBusy: photo.adding ? photoText("processing") : photo.removing ? photoText("deleting") : "",
    photoError: photo.error ? photoProblem(photo.error) : "", onRetryPhoto: photo.file ? () => void addPhoto(section, photo.file) : undefined,
    photoLost: view.photoLost, dateLocked: view.dateLocked,
    saving: flags.saving, reading: flags.reading, direct: flags.direct, draftRestored: draft.restored,
    unread: flags.unread ? { onRetry: session.retry, onDirect: session.direct } : null,
    error: draft.error && !["changed", "photo"].includes(draft.error) ? words().error[draft.error] : "", // a photo says its own
    // Asked only after a submit found it, and answered by submitting again or not at all.
    conflict: draft.error === "changed" ? view.conflict : null,
    onConflictConfirm: () => { session.change({ seen: view.conflict }); void session.save(); },
    onConflictCancel: () => session.fail(""),
  };
}

// A closed panel is not drawn again, so it does not read the ledger on every change.
const Panel = memo(function Panel({ sections, states, panel, lang, onSegment, onClose }) {
  const t = moneyText[lang] || moneyText.en;
  const [picking, setPicking] = useState(false);
  const segment = onScreen(panel, states);
  const draft = states[segment], { session } = sections[segment];
  // Another section was asked for and its draft is still read: the one that stays on screen takes no input any more,
  // or its save would close the panel over what is typed into the other.
  const leaving = segment !== panel.segment;
  // Nothing is drawn, and the ledger not read, while the panel still waits for its draft.
  const drawn = Boolean(draft.row) && viewOf(draft).shown;
  const ledger = drawn && segment === "money" ? shownLedger() : null;
  const recentIds = useMemo(() => ledger && recentCategoryIds(ledger), [ledger]);
  if (!drawn) return null;
  const view = viewOf(draft);
  const shared = {
    open: panel.open, onOpenChange: next => { if (!next) onClose(); }, lang, segment, locked: view.locked, onSegment,
    onFocusTimer: () => { onClose(); openFocus(); },
  };

  if (segment === "mood") {
    const mood = moodProps(sections.mood, draft);
    return <>
      <CaptureSheet {...shared} mood={{ ...mood, saving: mood.saving || leaving, onPickDate: () => setPicking(true) }} />
      <DatePicker open={picking && panel.open} onClose={() => setPicking(false)} title={t.date} closeLabel={t.close} value={mood.value.date}
        max={mood.today} locale={t.locale} prevLabel={t.prevMonth} nextLabel={t.nextMonth}
        onPick={date => { sections.mood.photos.dismiss(); session.change({ date }); }} />
    </>;
  }

  const { defaultCurrency, perEntryCurrency } = ledger.settings;
  const value = viewValue(draft.row, ledger, today());
  return (
    <CaptureSheet {...shared} onBlockedSwitch={view.saving ? session.hurry : undefined}
      value={value} onChange={(next, patch) => session.change(patch)} onSubmit={session.save} onError={session.fail} error={draft.error || ""}
      saving={view.saving || leaving} reading={view.reading} unread={view.unread ? { onRetry: session.retry, onDirect: session.direct } : null} direct={view.direct}
      draftRestored={draft.restored} today={today()} categories={ledger.categories} recentIds={recentIds}
      accounts={ledger.accounts.filter(account => !account.archived).map(account => ({ id: account.id, label: account.name }))}
      currencies={perEntryCurrency ? CURRENCIES : null} baseCurrency={defaultCurrency}
      rate={value.currency === defaultCurrency ? null : cachedRate(ledger, value.currency, value.date)}
      learnKey={L().merchantKey(value.note)} readClipboard={clipboardText} />
  );
}, (before, after) => !before.panel.open && !after.panel.open);

export function CaptureHost() {
  useData();
  const lang = useLang();
  const [panel, setPanel] = useState({ open: false, segment: "money", behind: false });
  const open = useRef(false); // for the callbacks below, which outlive a render
  open.current = panel.open;
  // Back counts from the press that opens the panel, so its layer is registered right then and held for the whole
  // opening; the sheet adds its own on top once it shows, and closing either way drops both.
  const back = useRef(null);
  const leave = () => {
    back.current?.();
    back.current = null;
  };

  const [sections] = useState(() => {
    // failed: what to say when the panel is closed by then. saved: what follows, after the panel is gone.
    const section = (form, rules, { failed, saved }) => ({
      rules,
      session: createDraftSession({
        form,
        store: drafts,
        rules,
        on: {
          writeFailed: () => showToast(words().draftFailed),
          failed: (error, direct) => { if (!open.current) showToast(failed(error, direct)); },
          saved: row => {
            leave();
            setPanel(current => ({ ...current, open: false }));
            haptic(MOTION.keypad.haptic.commit);
            saved(row);
          },
        },
      }),
    });
    const photos = createMoodPhoto();
    // The draft goes to disk again before its photo goes to the day; a direct entry has no draft.
    const keep = async row => {
      if (!mood.session.getState().direct && !await drafts.put("capture", row)) showToast(words().draftFailed);
    };
    const mood = section("capture", moodRules({
      data: readData,
      today,
      photos,
      commit: async row => {
        const result = await saveDay({ submit, data: readData(), row, photos, keep });
        if (row.values.photo && (result.ok || result.row)) {
          if (!result.ok) repaintDay(); // the photo is on its day already
          void refreshPhotos(photos, row.date);
        }
        return result;
      },
    }), {
      // Closed, a direct input is gone: the message must not say it is still there.
      failed: (error, direct) => (direct ? moodWords().lost : error === "changed" ? moodWords().changed
        : error === "photo" ? photoProblem(photos.getState().error) : words().error.save),
      saved: () => { showToast(moodWords().saved); repaintDay(); },
    });
    return {
      mood: { ...mood, photos },
      money: section("money", moneyRules({
        ledger: shownLedger,
        today,
        newId: () => L().createId(),
        commit: (value, recordId) => saveEntry({ submit, ledger: shownLedger(), value, recordId, today: today(), lang: pageState.currentLang }),
      }), {
        failed: (error, direct) => words().error[direct ? "lost" : error],
        saved: row => { showToast(words().saved); void followUp(row.date.slice(0, 7)); },
      }),
    };
  });
  const { mood, money } = sections;
  const states = {
    mood: useSyncExternalStore(mood.session.subscribe, mood.session.getState),
    money: useSyncExternalStore(money.session.subscribe, money.session.getState),
  };
  useSyncExternalStore(mood.photos.subscribe, mood.photos.getState);
  // While a money entry is being saved the panel stays: closed, the entry could be changed on the Money page before a
  // failed save is tried again, and the retry would report as saved what it did not write.
  const close = () => {
    if (money.session.getState().phase === "saving") return void money.session.hurry();
    leave();
    setPanel(current => ({ ...current, open: false }));
    // A direct entry is gone with the panel, its photo too; a draft's stays in memory.
    const { phase, direct, row } = mood.session.getState();
    if (phase === "editing" && direct && row.values.photo) mood.photos.drop(row.values.photo.backupId);
    mood.session.close();
    money.session.close();
  };
  // A section is read when it is first shown, not before.
  const onSegment = segment => {
    const { session } = sections[segment];
    try {
      if (session.getState().phase === "closed") session.open();
    } catch (error) {
      return openFailed(error); // the section on screen stays, and the tab can be pressed again
    }
    mood.photos.cancel();
    setPanel(current => ({ ...current, segment, from: onScreen(current, states) }));
  };

  useLayoutEffect(() => {
    // date: the day Today shows, when opened from its spending card. It starts a new draft, never on a day to come.
    setCaptureOpener((wanted = "money", { date, behind = false } = {}) => {
      if (open.current) return;
      // A write under way: back to its section, whatever was asked for.
      const segment = Object.keys(sections).find(key => sections[key].session.getState().phase === "saving") || wanted;
      try {
        back.current ||= registerBackLayer("sheet", close);
        // A save that failed after the panel had closed left its section open: every opening reads anew.
        Object.values(sections).forEach(section => section.session.close());
        sections.mood.photos.cancel(); // what was still being prepared when the panel was left, and old errors
        sections[segment].session.open(date && date < today() ? date : undefined);
        setPanel({ open: true, segment, behind });
      } catch (error) {
        leave();
        openFailed(error);
      }
    });
    return () => setCaptureOpener(null);
  }, [sections]);
  // The Back controller skips a layer that ignored a close, and the next Back would leave the app: each press gets a
  // new one, above the sheet's own (as while an import runs, FirstRun.jsx).
  const holding = panel.open && states.money.phase === "saving";
  useLayoutEffect(() => {
    if (!holding) return undefined;
    let drop;
    const hold = () => { drop = registerBackLayer("dialog", () => { drop(); hold(); money.session.hurry(); }); };
    hold();
    return () => drop();
  }, [holding, money]);
  const segment = onScreen(panel, states);
  const shown = panel.open && viewOf(states[segment]).shown;
  // Once the money form is on screen: the write copies the whole record.
  useEffect(() => {
    if (!shown || segment !== "money") return undefined;
    const frame = requestAnimationFrame(() => setTimeout(keepCategories));
    return () => cancelAnimationFrame(frame);
  }, [shown, segment]);
  useLayoutEffect(() => (shown && panel.behind ? pushBack() : undefined), [shown, panel.behind]);
  // How many photos the draft's day has, for the limit the control shows.
  const photoDay = shown && segment === "mood" ? states.mood.row.date : "";
  useEffect(() => { if (photoDay) void mood.photos.load(photoDay); }, [photoDay, mood]);

  return <Panel sections={sections} states={states} panel={panel} lang={lang} onSegment={onSegment} onClose={close} />;
}
