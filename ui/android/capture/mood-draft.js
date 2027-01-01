// The mood and habits rules for ../draft-session.js. A stored row is {date, values, seen}: values holds only what the
// user touched (mood, reason, note, habits {id: done}, photo {backupId, savedOn}, a date picked by hand), seen what
// the day's record said before each of them was first touched. Everything else is read from the record at each opening.
import { activeHabitsOn, logOn } from "../../../core/model.js";
import { isDay } from "./money-draft.js";

const TEXTS = ["reason", "note"];
// The reason is saved trimmed, as the Today page's dialog does (ui/views/DailyToolCard.jsx).
const clean = (key, text) => (key === "reason" ? text.trim() : text);
const any = object => Object.keys(object).length > 0;

function recordOf(data, day) {
  const log = logOn(data, day);
  return { mood: log.mood || "", reason: log.moodReason || "", note: log.note || "", completed: log.completed || [] };
}

/** The day's ticks after these changes, in the order the Today page writes them (ui/today-actions.js toggleHabit). */
export const withHabits = (completed, changes) => [
  ...completed.filter(id => !(id in changes)),
  ...Object.keys(changes).filter(id => changes[id]),
];

/**
 * The one rule, at each opening and at submit: an item of the draft against the day's record as it is now. Equal to
 * the draft: nothing to write. Equal to what was seen: write it. Neither: someone wrote since — a tap (mood, habit)
 * gives way (stale), a text stays and is asked about (conflict, with the stored text).
 */
export function compare(row, data) {
  const day = row.date; // a draft stays on its day, also one the clock has since gone back behind
  const record = recordOf(data, day);
  const write = {}, habits = {}, conflict = {}, stale = { mood: false, habits: [] };
  for (const key of ["mood", ...TEXTS]) {
    if (!(key in row.values)) continue;
    const draft = clean(key, row.values[key]), now = clean(key, record[key]), seen = row.seen[key];
    if (draft === now) continue;
    const untouched = typeof seen === "string" && clean(key, seen) === now; // null: a text the user never saw
    if (key === "mood") {
      if (untouched) write.mood = draft;
      else stale.mood = true;
    } else if (untouched) write[key] = draft;
    else conflict[key] = record[key];
  }
  const active = new Set(activeHabitsOn(data, day).map(habit => habit.id));
  for (const [id, done] of Object.entries(row.values.habits || {})) {
    if (!active.has(id) || done === record.completed.includes(id)) continue;
    if (row.seen.habits?.[id] === record.completed.includes(id)) habits[id] = done;
    else stale.habits.push(id);
  }
  return { record, write, habits, conflict, stale };
}

/**
 * data(): the main record. commit(row): saves it (./mood-submit.js).
 * photos: find(date, backupId) looks in the photo library, has(backupId) in memory; adopt and drop (./mood-photo.js).
 * change takes what the user just changed: mood, reason, note, completed (the whole list), photo (null: removed),
 * date only when the user picked one (null: "use today"), seen (the stored texts the user agreed to replace).
 */
export function moodRules({ data, today, commit, photos }) {
  // Rows a date change just made, for the "taps are now that day's" notice: never stored.
  const swapped = new WeakSet();
  // Rows whose photo is gone from memory and was never stored, for "choose the photo again".
  const lost = new WeakSet();
  // What the library has of a row's photo, looked up in done() and applied in prune(): the session asks for the latter
  // only while the opening still stands.
  const found = new WeakMap();

  const view = row => {
    const { record, write, habits, conflict } = compare(row, data());
    return {
      date: row.date,
      mood: write.mood ?? record.mood,
      reason: row.values.reason ?? record.reason,
      note: row.values.note ?? record.note,
      completed: withHabits(record.completed, habits),
      conflict: any(conflict) ? conflict : null,
      dateLocked: Boolean(row.values.photo?.savedOn),
      swapped: swapped.has(row),
      photo: row.values.photo?.backupId || "",
      photoLost: lost.has(row),
    };
  };

  const change = (row, patch) => {
    const day = row.date;
    const { record, conflict, stale } = compare(row, data());
    const shown = view(row);
    const values = { ...row.values }, seen = { ...row.seen, ...patch.seen };
    let ticks = { ...values.habits }, seenTicks = { ...seen.habits };
    // A tap that gave way is gone for good; made again, it counts from what is there now.
    if (stale.mood) { delete values.mood; delete seen.mood; }
    for (const id of stale.habits) { delete ticks[id]; delete seenTicks[id]; }

    for (const key of ["mood", ...TEXTS]) {
      if (!(key in patch) || patch[key] === shown[key]) continue; // the picker reports mood and reason together
      // Put back to exactly what the record says: untouched again, as the row removed for it would be.
      if (patch[key] === record[key]) { delete values[key]; delete seen[key]; continue; }
      // Counted from what is there now, unless the question about another text is still open.
      if (!(key in conflict)) seen[key] = record[key];
      values[key] = patch[key];
    }
    if (patch.completed) {
      for (const { id } of activeHabitsOn(data(), day)) {
        const done = patch.completed.includes(id);
        if (done === shown.completed.includes(id)) continue;
        const stored = record.completed.includes(id);
        if (done === stored) { delete ticks[id]; delete seenTicks[id]; continue; }
        seenTicks[id] = stored;
        ticks[id] = done;
      }
    }
    if ("photo" in patch) {
      if (patch.photo) values.photo = patch.photo;
      else delete values.photo;
    }

    let date = day, moved = false;
    // Locked while the photo is already on its day: the record has to follow it there.
    if (patch.date !== undefined && !row.values.photo?.savedOn) {
      date = patch.date ?? today();
      if (date !== day) {
        moved = "mood" in values || activeHabitsOn(data(), day).some(habit => habit.id in ticks);
        delete values.mood;
        delete seen.mood;
        ticks = {};
        seenTicks = {};
        // The words go along; an emptied text has none and stays behind. Over a text of the new day they have never
        // seen, they are always asked about.
        const there = recordOf(data(), date);
        for (const key of TEXTS) {
          if (!(key in values)) continue;
          if (values[key].trim()) seen[key] = clean(key, there[key]) ? null : "";
          else { delete values[key]; delete seen[key]; }
        }
      }
      if (patch.date === null) delete values.date;
      else values.date = date;
    }

    delete values.habits;
    delete seen.habits;
    if (any(ticks)) { values.habits = ticks; seen.habits = seenTicks; }
    const next = { date, values, seen };
    if (moved) swapped.add(next);
    if (lost.has(row) && !values.photo) lost.add(next);
    return next;
  };

  // Once a row is read, a tap that gave way or that the record already says is gone for good: left in the row, it
  // would come back when the day is set back to what it first was. Words stay.
  const pruneTaps = row => {
    const { record, stale } = compare(row, data());
    const values = { ...row.values }, seen = { ...row.seen };
    let dropped = false;
    if ("mood" in values && (stale.mood || values.mood === record.mood)) {
      delete values.mood;
      delete seen.mood;
      dropped = true;
    }
    const ticks = { ...values.habits }, seenTicks = { ...seen.habits };
    for (const [id, done] of Object.entries(ticks)) {
      if (!stale.habits.includes(id) && done !== record.completed.includes(id)) continue;
      delete ticks[id];
      delete seenTicks[id];
      dropped = true;
    }
    if (!dropped) return row;
    delete values.habits;
    delete seen.habits;
    if (any(ticks)) { values.habits = ticks; seen.habits = seenTicks; }
    return { date: row.date, values, seen };
  };

  // Something left to write or to ask about, a photo, or a date picked by hand.
  const holds = row => {
    const { write, habits, conflict } = compare(row, data());
    return any(write) || any(habits) || any(conflict) || Boolean(row.values.photo) || "date" in row.values;
  };

  // The photo of a row just read. savedOn speaks first: written there and not in the library, it was removed elsewhere
  // and goes without a word; only a photo never stored is taken from memory.
  const prune = row => {
    const next = pruneTaps(row);
    const photo = row.values.photo;
    if (!photo) return next;
    const stored = found.get(row);
    if (stored) {
      photos.adopt(photo.backupId, stored);
      if (photo.savedOn === stored.date) return next;
      return { ...next, values: { ...next.values, photo: { backupId: photo.backupId, savedOn: stored.date } } };
    }
    if (!photo.savedOn && photos.has(photo.backupId)) return next;
    photos.drop(photo.backupId);
    const values = { ...next.values };
    delete values.photo;
    const left = { ...next, values };
    if (photo.savedOn) return holds(left) ? left : null;
    lost.add(left);
    return left;
  };

  return {
    fresh: day => ({ date: day || today(), values: {}, seen: {} }),
    valid: row => isDay(row?.date, "9999-12-31") && Boolean(row.values) && typeof row.values === "object"
      && Boolean(row.seen) && typeof row.seen === "object",
    view,
    change,
    holds,
    prune,
    // Asked when a row is read, so the notices of a date change and a lost photo do not outlive the panel.
    done: row => {
      swapped.delete(row);
      lost.delete(row);
      const photo = row.values.photo;
      if (!photo) return !holds(row);
      return photos.find(row.date, photo.backupId).then(stored => { found.set(row, stored); return false; });
    },
    commit,
  };
}
