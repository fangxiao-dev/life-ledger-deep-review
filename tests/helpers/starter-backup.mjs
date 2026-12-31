// A complete backup holding habits of the old starter pack (wake, move, protein) and one of the user's own: what an
// early user's export looks like. Android must restore exactly these.
import { createBackup } from "../../core/backup.js";

const habit = (id, name) => ({ id, name, icon: "target", color: "sage", active: true,
  versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", scheduleTime: "", periodTarget: null, countsTowardDaily: true, effectiveDate: "2026-01-01" }] });
export const OLD_IDS = ["wake", "move", "protein", "mine"];
export const oldStarterBackup = () => ({ name: "old.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(createBackup("all", {
  state: { habits: OLD_IDS.map((id, i) => habit(id, `习惯 ${"ABCD"[i]}`)), logs: { "2026-01-02": { completed: ["wake"] } } },
  storage: { getItem: () => null }, suffix: "",
}))) });
