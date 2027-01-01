// From the mood and habits draft to the day: first the photo, then the record. Only what the user changed is written, as
// the Today page writes it (ui/today-actions.js, ui/views/DailyToolCard.jsx); every other field goes back as it was.
import { logOn } from "../../../core/model.js";
import { compare, withHabits } from "./mood-draft.js";

const any = object => Object.keys(object).length > 0;

/**
 * {ok: true} or {ok: false, error: "changed" | "photo" | "save", row?}. "changed": a text was written elsewhere since
 * the user saw it; the record is not written. row: the photo is on its day now, go on with this one.
 * data: the record now; writing goes through submit (commit-entry). photos: ./mood-photo.js. keep(row): puts the draft
 * on disk, before the photo goes to its day.
 */
export async function saveDay({ submit, data, row, photos, keep }) {
  const day = row.date;
  const first = compare(row, data);
  if (any(first.conflict)) return { ok: false, error: "changed" }; // asked before the photo is stored
  const { photo } = row.values;
  let back = {};
  if (photo) {
    // A kill from here on must find the id under this date, or the photo would be picked again for another day.
    if (!photo.savedOn) await keep(row);
    try { await photos.save(day, photo.backupId); } catch { return { ok: false, error: "photo" }; }
    if (!photo.savedOn) back = { row: { ...row, values: { ...row.values, photo: { ...photo, savedOn: day } } } };
  }
  if (!any(first.write) && !any(first.habits)) return { ok: true };
  const result = await submit("capture", current => {
    // Again, against the record as it is at this moment.
    const { write, habits, conflict } = compare(row, current);
    if (any(conflict)) throw new Error("changed"); // submit saves nothing then
    if (!any(write) && !any(habits)) return;
    const log = logOn(current, day);
    const next = { ...log };
    if ("mood" in write) Object.assign(next, { mood: write.mood, moodReason: log.moodReason || "" });
    if ("reason" in write) next.moodReason = write.reason;
    if ("note" in write) next.note = write.note;
    if (any(habits)) next.completed = withHabits(log.completed || [], habits);
    current.logs[day] = next;
  }).catch(error => ({ ok: false, error })); // whatever happens, a stored photo has to be handed back
  return result.ok ? { ok: true } : { ok: false, error: result.error?.message === "changed" ? "changed" : "save", ...back };
}
