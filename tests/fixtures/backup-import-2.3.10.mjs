// importedPayload() as released in 2.3.10 (git show cb1065d:core/backup.js), with that release's backup version. It
// stands for an older app that is handed a newer file.
import { BACKUP_FORMAT, cloneData, seed } from "../../core/config.js";
import { isRecord } from "../../core/backup.js";
import { importedBackupPreferences } from "../../core/preferences.js";
import { validPlanning } from "../../core/planning.js";

const BACKUP_SCHEMA_VERSION = 4;
const cleanedInsights = value => cloneData(value);

export function importedPayload(raw) {
  const modern = raw?.format === BACKUP_FORMAT && isRecord(raw.data);
  if (modern && Number(raw.schemaVersion) > BACKUP_SCHEMA_VERSION) throw new Error("unsupported-backup-version");
  const payload = modern ? raw.data : raw;
  if (!isRecord(payload) || !Array.isArray(payload.habits) || !isRecord(payload.logs)) throw new Error("invalid-backup");
  if (payload.habits.some(habit => !isRecord(habit) || typeof habit.id !== "string" || !Array.isArray(habit.versions) || !habit.versions.every(v => isRecord(v) && typeof v.effectiveDate === "string"))) throw new Error("invalid-habits");
  for (const key of ["reviews", "dailyGoals", "weeklyGoals", "weeklyOutputs", "weeklyReviews"]) {
    if (payload[key] !== undefined && !isRecord(payload[key])) throw new Error(`invalid-${key}`);
  }
  if (!Object.values(payload.logs).every(log => isRecord(log) && (log.completed === undefined || Array.isArray(log.completed)))) throw new Error("invalid-logs");
  if (!Object.values(payload.weeklyGoals || {}).every(goals => Array.isArray(goals) && goals.every(goal => isRecord(goal) || typeof goal === "string"))) throw new Error("invalid-weeklyGoals");
  if (payload.planning !== undefined && !validPlanning(payload.planning)) throw new Error("invalid-planning");
  if (payload.focusSessions !== undefined && (!Array.isArray(payload.focusSessions) || !payload.focusSessions.every(isRecord))) throw new Error("invalid-focusSessions");
  if (payload.longTermGoals !== undefined && (!Array.isArray(payload.longTermGoals) || !payload.longTermGoals.every(isRecord))) throw new Error("invalid-longTermGoals");
  if (payload.focusSettings !== undefined && !isRecord(payload.focusSettings)) throw new Error("invalid-focusSettings");
  const scope = modern ? raw.scope : payload.exportMeta === undefined ? "all" : payload.exportMeta?.scope;
  if (!["all", "month", "week", "day"].includes(scope) ||
      (modern && payload.exportMeta?.scope !== undefined && payload.exportMeta.scope !== scope)) throw new Error("invalid-backup-scope");
  return {
    modern,
    scope,
    exportedAt: modern ? raw.exportedAt : payload.exportMeta?.exportedAt,
    preferences: modern ? importedBackupPreferences(raw) : null,
    data: {
      ...cloneData(seed),
      ...(scope === "all" && payload.planning !== undefined ? { planning: cloneData(payload.planning) } : {}),
      habits: cloneData(payload.habits),
      logs: cloneData(payload.logs),
      reviews: cloneData(payload.reviews || {}),
      dailyGoals: cloneData(payload.dailyGoals || {}),
      weeklyGoals: cloneData(payload.weeklyGoals || {}),
      longTermGoals: cloneData(payload.longTermGoals || []),
      weeklyOutputs: cloneData(payload.weeklyOutputs || {}),
      weeklyReviews: cloneData(payload.weeklyReviews || {}),
      focusSessions: cloneData(payload.focusSessions || []),
      focusSettings: { ...cloneData(seed.focusSettings), ...cloneData(payload.focusSettings || {}) },
      ...(isRecord(payload.quoteSettings) ? { quoteSettings: cloneData(payload.quoteSettings) } : {}),
      ...(isRecord(payload.ledger) ? { ledger: cloneData(payload.ledger) } : {}),
      ...(isRecord(payload.insights) && isRecord(payload.insights.weeks) && isRecord(payload.insights.marks) ? { insights: cleanedInsights(payload.insights) } : {}),
      ...(isRecord(payload.health) && (isRecord(payload.health.sleep) || isRecord(payload.health.steps) || isRecord(payload.health.vitals)) ? { health: cloneData(payload.health) } : {}),
    },
  };
}
