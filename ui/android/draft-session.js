// The one owner of a form's unsent input (contract capture-draft): when its row is read, written and removed, and what
// state the form is in. One row per form. No UI and no field names; the form's rules say the rest:
//   fresh(day) -> row            valid(row)            view(row) -> what the form shows
//   change(row, patch) -> row    holds(row): worth keeping        done(row): its record is saved (may answer later)
//   prune(row) -> row (optional): a row just read without what it must never bring back; the same object if nothing
//   commit(row) -> {ok} | {ok: false, error, row?}     error "save": the disk did not take the record
//                                                      row: part of it is saved, go on with this one
// closed -> reading -> editing -> saving -> closed. reading -> unread when the row cannot be had: the user retries, or
// goes on without a draft ("direct"), which leaves the stored row alone and is gone when the panel is closed.
export const SLOW_READ_MS = 400;
export const GIVE_UP_MS = 5000;
export const SLOW_SAVE_MS = 1000;
export const SLOW_WRITE_MS = 3000;

export function createDraftSession({ form, rules, store, on, timers = globalThis }) {
  let now = { phase: "closed" };
  let turn = 0; // a late timer or answer of an earlier wait is dropped
  // The draft row whose latest write did not say it is on disk: an opening shows it before anything stored. Only a row
  // that was read gets here; a direct input never does, or a row nobody has read would be taken for this one.
  let unsaved = null;
  const listeners = new Set();
  const set = next => { now = next; listeners.forEach(listener => listener()); };
  const after = (ms, then) => timers.setTimeout(then, ms);
  const slowAfter = (ms, mine) => after(ms, () => { if (turn === mine) set({ ...now, slow: true }); });

  // Saving has no limit: a slow write is neither failed nor sent again (contract commit-entry).
  const persist = row => {
    unsaved = row;
    const silent = after(SLOW_WRITE_MS, on.writeFailed);
    void (rules.holds(row) ? store.put(form, row) : store.remove(form)).then(ok => {
      timers.clearTimeout(silent);
      if (!ok) on.writeFailed();
      else if (unsaved === row) unsaved = null; // only the latest write speaks for the latest input
    });
  };

  const read = (day, slow) => {
    const mine = ++turn;
    const held = unsaved;
    set({ phase: "reading", day, slow, row: rules.fresh(day) });
    const soon = slowAfter(SLOW_READ_MS, mine);
    const giveUp = () => {
      if (turn !== mine) return;
      turn += 1;
      set({ phase: "unread", day, row: rules.fresh(day) });
    };
    const limit = after(GIVE_UP_MS, giveUp);
    (held ? Promise.resolve(rules.holds(held) ? held : null) : store.read(form)).then(async stored => {
      if (turn !== mine) return;
      let row = rules.valid(stored) ? stored : null;
      // May take a while (a photo to look up): within the same five seconds, and nothing is removed when they pass.
      const done = row !== null && await rules.done(row);
      if (turn !== mine) return;
      timers.clearTimeout(soon);
      timers.clearTimeout(limit);
      if (done) {
        void store.remove(form);
        row = null;
      }
      const kept = row && rules.prune ? rules.prune(row) : row;
      set({ phase: "editing", row: kept || rules.fresh(day), restored: kept !== null });
      if (held || kept !== row) persist(now.row); // once more, or without what was pruned
    }).catch(error => {
      console.error("Life Ledger: the draft was not read", error);
      giveUp();
    });
  };

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getState: () => now,

    /** day: what the opening carries in; it starts a new draft only. A write under way is shown again as it is. */
    open(day) { if (now.phase !== "saving") read(day, false); },
    retry() { if (now.phase === "unread") read(now.day, true); },
    direct() { if (now.phase === "unread") set({ phase: "editing", row: now.row, direct: true }); },

    change(patch) {
      if (now.phase !== "editing") return;
      const row = rules.change(now.row, patch);
      set({ ...now, row, error: "" });
      if (!now.direct) persist(row);
    },
    /** Something to tell about the input, without changing it. */
    fail(error) { if (now.phase === "editing") set({ ...now, error }); },

    /** A write under way says so at once, not only after SLOW_SAVE_MS. */
    hurry() { if (now.phase === "saving" && !now.slow) set({ ...now, slow: true }); },

    async save() {
      if (now.phase !== "editing") return;
      const { row, direct, restored } = now;
      const mine = ++turn;
      set({ phase: "saving", row, direct, restored, slow: false });
      const slow = slowAfter(SLOW_SAVE_MS, mine);
      let result;
      try {
        result = await rules.commit(row);
      } catch (error) {
        console.error("Life Ledger: the draft was not saved", error);
        result = { ok: false, error: "save" };
      }
      timers.clearTimeout(slow);
      turn += 1;
      if (!result.ok) {
        set({ phase: "editing", row: result.row || row, direct, restored, error: result.error });
        if (result.row && !direct) persist(result.row);
        on.failed(result.error, direct);
        return;
      }
      // Not waited for. A direct entry never touched the row, so the older draft stays, also the one in memory.
      if (!direct) {
        void store.remove(form);
        unsaved = null;
      }
      set({ phase: "closed", row });
      on.saved(row);
    },

    close() {
      if (now.phase === "saving") return;
      turn += 1;
      set({ phase: "closed", row: now.row });
    },
  };
}

/** What the state means for the panel. */
export const viewOf = ({ phase, slow, direct }) => ({
  // The panel waits for the draft; only a slow read shows it early.
  shown: phase !== "reading" || Boolean(slow),
  // Nothing but closing (and the two buttons of "unread") works unless editing; the segments neither.
  locked: phase === "reading" || phase === "unread" || phase === "saving",
  reading: phase === "reading",
  unread: phase === "unread",
  saving: phase === "saving" && (slow ? "slow" : true),
  direct: Boolean(direct),
});
