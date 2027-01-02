// What the old pages did after an entry: repair old bank imports, then post the fixed items that are due. The order
// matters: an import not yet repaired is not recognised as this month's item and would be posted a second time.
// Android's only copy; TKT-09 reuses it. Needs core/ledger-core.js and bank-import.js loaded.
import { tidyLedger } from "./money-submit.js";

/** The new ledger, or null when nothing changes. The sample workspace is repaired but never posts. */
export function catchUp(ledger, { today, lang, demo = false }) {
  const core = globalThis.LifeLedgerLedger;
  const repaired = globalThis.LifeLedgerBankImport.refreshImportedRows(core.normalize(ledger, { lang }));
  const posted = demo ? null : core.autoPostDueMonthlyRecurring(repaired.ledger, { lang, today });
  return repaired.changed || posted ? (posted || repaired).ledger : null;
}

// loadMoney loads the bank import script. When that fails nothing is repaired or posted; a later entry catches up.
export async function afterEntry({ submit, loadMoney, today, lang }) {
  try { await loadMoney(); } catch { return { ok: false }; }
  return submit("money-followup", data => {
    if (!data.ledger) return;
    tidyLedger(data, lang);
    const next = catchUp(data.ledger, { today, lang, demo: Boolean(data.meta?.demo?.active) });
    if (next) data.ledger = next;
  });
}
