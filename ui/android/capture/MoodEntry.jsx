// The mood and habits section of the capture panel (screen 04). Controlled: it shows `value` and reports the next one
// with onChange; photo changes go to onPhoto (PhotoControl's kinds), and without it there are no photo controls.
// It saves nothing and decides no date.
// value: {date, mood, reason, completed: [habit id], note, photos: [at most one new photo]}
// changed: whether anything differs from what was there when the panel opened; without it there is nothing to submit.
// progress: {done, total} from core. savedPhotos: photos the day already has.
// saving: false, true, or "slow" (says it is still saving). conflict: null, or {reason?, note?} as they are stored now.
// dateLocked: the photo is already on that day, so neither date control works until it is submitted or removed.
// swapped: a date change just replaced the taps with that day's. reading, unread ({onRetry, onDirect}), direct: as in
// MoneyEntry.
// switcher: the panel's section switch, drawn between the head and the form. onPickDate opens the caller's picker.
import React from "react";
import { Button } from "react-aria-components";
import { Pill } from "../../kit/Pill.jsx";
import { ConfirmDialog } from "../../kit/ConfirmDialog.jsx";
import { MoodPicker } from "../shared/MoodPicker.jsx";
import { HabitChecks } from "../shared/HabitChecks.jsx";
import { PhotoControl } from "../shared/PhotoControl.jsx";
import { moodText } from "./mood-text.js";
import { moneyText } from "./money-text.js";
import "./mood-entry.css";

export function MoodEntry({ lang = "zh", value, onChange, onPhoto, onSubmit, today, onPickDate, habits, progress, savedPhotos = 0, changed = false,
  saving = false, error = "", photoBusy = "", photoError = "", onRetryPhoto, draftRestored = false, photoLost = false, conflict = null,
  onConflictConfirm, onConflictCancel, switcher = null, swapped = false, reading = false, unread = null, direct = false, dateLocked = false }) {
  const t = moodText[lang] || moodText.en;
  const shared = moneyText[lang] || moneyText.en; // what both sections say about their drafts
  const set = patch => onChange({ ...value, ...patch });
  const isToday = value.date === today;
  const day = new Intl.DateTimeFormat(t.locale, { year: value.date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${value.date}T00:00:00Z`));
  const dayLabel = isToday ? `${t.today} ${day}` : day;
  const off = Boolean(saving) || reading || Boolean(unread);
  const conflictBody = !conflict ? "" : !("reason" in conflict) ? t.conflictBody(conflict.note)
    : "note" in conflict ? t.conflictBoth(conflict.reason, conflict.note) : t.conflictReason(conflict.reason);
  return (
    <div className="ll-mood" data-waiting={reading || unread ? "" : undefined}>
      <div className="ll-mood-scroll">
        <div className="ll-mood-head">
          <h2>{t.title}</h2>
          <Pill label={t.dateLabel(dayLabel)} isDisabled={off || dateLocked} onPress={onPickDate}>{dayLabel} ▾</Pill>
        </div>
        {switcher}
        {draftRestored && (
          <div className="ll-mood-draft" role="status">
            <span>{isToday ? t.restored : t.restoredFrom(day)}{photoLost && ` ${t.photoLost}`}</span>
            {!isToday && <Button className="ll-mood-link" isDisabled={off || dateLocked} onPress={() => set({ date: today })}>{t.toToday}</Button>}
          </div>)}
        {dateLocked && <p className="ll-mood-locked" role="status">{t.dateLocked(day)}</p>}
        <div className="ll-mood-swapped" role="status">{swapped && t.swapped(isToday ? "" : day)}</div>

        <section>
          <div className="ll-mood-section"><h3>1. {t.moodHeading}</h3>{value.mood && <span>{t.picked(t.picker.moods[value.mood])}</span>}</div>
          <MoodPicker value={{ mood: value.mood, reason: value.reason }} onChange={set} labels={isToday ? t.picker : { ...t.picker, title: t.picker.titleThatDay }} isDisabled={off} />
        </section>

        <section>
          <div className="ll-mood-section"><h3>2. {t.habitsHeading}</h3>{habits.length > 0 && progress && <span>{(isToday ? t.doneToday : t.doneThatDay)(progress.done, progress.total)}</span>}</div>
          <HabitChecks habits={habits} value={value.completed} onChange={completed => set({ completed })} label={t.habitsHeading} emptyText={t.noHabits} isDisabled={off} />
        </section>

        <section>
          <div className="ll-mood-section"><h3>3. {t.noteHeading}</h3></div>
          <div className="ll-mood-note">
            <textarea aria-label={t.noteHeading} placeholder={isToday ? t.notePlaceholder : t.notePlaceholderThatDay} rows={3} value={value.note} disabled={off}
              onChange={event => set({ note: event.target.value })} />
            <div className="ll-mood-note-foot">
              {onPhoto && <PhotoControl compact addLimit={1} value={value.photos} onChange={onPhoto} labels={t.photo} savedCount={savedPhotos}
                busy={photoBusy} error={photoError} onRetry={onRetryPhoto} isDisabled={off} />}
              <span className="ll-mood-count">{t.count([...value.note].length)}</span>
            </div>
          </div>
        </section>
      </div>

      {error && <p className="ll-mood-error" role="alert">{error}</p>}
      {saving === "slow" && <p className="ll-mood-status" role="status">{t.saving}</p>}
      {reading && <p className="ll-mood-status" role="status">{shared.reading}…</p>}
      {unread && (
        <div className="ll-money-unread" role="alert">
          <p>{shared.unread}</p>
          <Button className="kit-action kit-action-confirm" data-mood-retry="" onPress={unread.onRetry}>{shared.retry}</Button>
          <Button className="kit-action" data-mood-direct="" onPress={unread.onDirect}>{shared.direct}</Button>
        </div>
      )}
      {direct && <p className="ll-mood-status">{shared.directNote}</p>}
      <Button className="ll-mood-primary ll-mood-submit" isDisabled={off || !changed || Boolean(photoBusy)} onPress={onSubmit}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>
        <span>{t.submit}</span>
      </Button>

      <ConfirmDialog open={conflict !== null} title={t.conflictTitle} body={conflictBody} confirm={t.overwrite} cancel={t.back}
        onConfirm={onConflictConfirm} onCancel={onConflictCancel} />
    </div>
  );
}
