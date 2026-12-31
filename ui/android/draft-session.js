// The one owner of a form's unsent input (contract capture-draft): when its row is read, written and removed, and what
// state the form is in. One row per form. No UI and no field names; the form's rules say the rest:
//   fresh(day) -> row            valid(row)            view(row) -> what the form shows
//   change(row, patch) -> row    holds(row): worth keeping        done(row): its record is saved (may answer later)
//   commit(row) -> {ok} | {ok: false, error}
// closed -> reading -> editing -> saving -> closed. reading -> unread when the row cannot be had: the user retries, or
// goes on without a draft ("direct"), which leaves the stored row alone.
export const SLOW_READ_MS = 400;
export const GIVE_UP_MS = 5000;
export const SLOW_SAVE_MS = 1000;
export const SLOW_WRITE_MS = 3000;

export function createDraftSession({ form, rules, store, on, timers = globalThis }) {
  let now = { phase: "closed" };
  let turn = 0; // a late timer or answer of an earlier wait is dropped
  const listeners = new Set();
  const set = next => { now = next; listeners.forEach(listener => listener()); };
  const after = (ms, then) => timers.setTimeout(then, ms);
  const slowAfter = (ms, mine) => after(ms, () => { if (turn === mine) set({ ...now, slow: true }); });

  // Saving has no limit: a slow write is neither failed nor sent again (contract commit-entry).
  const persist = row => {
    const silent = after(SLOW_WRITE_MS, on.writeFailed);
    void (rules.holds(row) ? store.put(form, row) : store.remove(form)).then(ok => {
      timers.clearTimeout(silent);
      if (!ok) on.writeFailed();
    });
  };

  const read = (day, slow) => {
    const mine = ++turn;
    set({ phase: "reading", day, slow, row: rules.fresh(day) });
    const soon = slowAfter(SLOW_READ_MS, mine);
    const giveUp = () => {
      if (turn !== mine) return;
      turn += 1;
      set({ phase: "unread", day, row: rules.fresh(day) });
    };
    const limit = after(GIVE_UP_MS, giveUp);
    store.read(form).then(async stored => {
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
      set({ phase: "editing", row: row || rules.fresh(day), restored: Boolean(row) });
    }).catch(error => {
      console.error("Life Ledger: the draft was not read", error);
      giveUp();
    });
  };

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getState: () => now,

    /** day: what the opening carries in; it starts a new draft only. */
    open(day) {
      if (now.phase === "saving") return; // a write under way is shown again as it is
      // So is, once, a direct input that was not saved, now with its date line: closing it again drops it.
      if (now.phase === "editing" && now.direct && now.failed) set({ ...now, failed: false, restored: true });
      else read(day, false);
    },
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

    async save() {
      if (now.phase !== "editing") return;
      const { row, direct, restored, failed } = now;
      const mine = ++turn;
      set({ phase: "saving", row, direct, restored, failed, slow: false });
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
        // "Not saved" is the disk; an input that was never sent (no amount, say) is not one.
        set({ phase: "editing", row, direct, restored, error: result.error, failed: failed || result.error === "save" });
        on.failed(result.error);
        return;
      }
      // Not waited for. A direct entry never touched the row, so the older draft stays.
      if (!direct) void store.remove(form);
      set({ phase: "closed", row });
      on.saved(row);
    },

    close() {
      if (now.phase === "saving" || now.phase === "editing" && now.direct && now.failed) return;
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
