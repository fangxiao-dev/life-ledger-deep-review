// From the mood and habits draft to the day's record: only what the user changed, written as the Today page writes it
// (ui/today-actions.js, ui/views/DailyToolCard.jsx); every other field of the day goes back as it was.
import { logOn } from "../../../core/model.js";
import { compare, withHabits } from "./mood-draft.js";

const any = object => Object.keys(object).length > 0;

/**
 * {ok: true} or {ok: false, error: "changed" | "save"}. "changed": a text was written elsewhere since the user saw
 * it; nothing is written. data: the record now; day: the draft's day; writing goes through submit (commit-entry).
 */
export async function saveDay({ submit, data, row, day }) {
  const first = compare(row, data, day);
  if (any(first.conflict)) return { ok: false, error: "changed" };
  if (!any(first.write) && !any(first.habits)) return { ok: true };
  const result = await submit("capture", current => {
    // Again, against the record as it is at this moment.
    const { write, habits, conflict } = compare(row, current, day);
    if (any(conflict)) throw new Error("changed"); // submit saves nothing then
    if (!any(write) && !any(habits)) return;
    const log = logOn(current, day);
    const next = { ...log };
    if ("mood" in write) Object.assign(next, { mood: write.mood, moodReason: log.moodReason || "" });
    if ("reason" in write) next.moodReason = write.reason;
    if ("note" in write) next.note = write.note;
    if (any(habits)) next.completed = withHabits(log.completed || [], habits);
    current.logs[day] = next;
  });
  return result.ok ? { ok: true } : { ok: false, error: result.error?.message === "changed" ? "changed" : "save" };
}
