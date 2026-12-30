// Made-up backups for the Android walkthroughs (journeys J2, J9, J12), dated around the given device day.
//   node scripts/android-fixtures.mjs <YYYY-MM-DD> <folder>   writes the files
//   node scripts/android-fixtures.mjs push                    writes them for the device's date and copies them
//                                                             to its Download folder (adb; ANDROID_SERIAL picks one)
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

globalThis.window ??= globalThis; // the two classic core scripts publish on window
await import("../core/ledger-core.js");
await import("../core/media-backup.js");
const { createBackup } = await import("../core/backup.js");

// A 4x4 grey JPEG, so the fixtures carry no picture of anything.
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAEAAQDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AAA//2Q==", "base64");

const pad = value => String(value).padStart(2, "0");
const dayKey = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function days(today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today || "")) throw new Error("give the device date as YYYY-MM-DD");
  const [y, m, d] = today.split("-").map(Number);
  return { today, yesterday: dayKey(new Date(y, m - 1, d - 1, 12)), lastMonth: dayKey(new Date(y, m - 2, 15, 12)) };
}

const habit = (id, name, effectiveDate) => ({ id, name, icon: "target", color: "sage", active: true,
  versions: [{ trackingMode: "check", target: 1, unit: "", frequency: "daily", scheduleTime: "", periodTarget: null, countsTowardDaily: true, effectiveDate }] });

function ledger(dates) {
  const L = globalThis.LifeLedgerLedger;
  const out = L.normalize(undefined, { lang: "zh" });
  const category = out.categories.find(item => item.kind === "expense" && !item.isGroup).id;
  out.transactions = dates.map((date, i) => ({ id: `t-${i + 1}`, accountId: out.accounts[0].id, categoryId: category,
    amountMinor: -(i + 1) * 100, currency: "EUR", date, note: `条目 ${i + 1}` }));
  return out;
}

const backup = state => createBackup("all", { state: { logs: {}, ...state }, storage: { getItem: () => null }, suffix: "" });

export async function fixtures(today) {
  const day = days(today);
  const habits = ["A", "B", "C"].map((letter, i) => habit(`h-${i + 1}`, `习惯 ${letter}`, `${day.lastMonth.slice(0, 7)}-01`));
  const logs = {
    [day.yesterday]: { completed: ["h-1"], mood: "", moodReason: "", note: "条目 1" },
    [day.lastMonth]: { completed: ["h-2"], mood: "", moodReason: "", note: "条目 2" },
  };
  const full = backup({ habits, logs, ledger: ledger([day.today, day.today, day.yesterday, day.yesterday, day.lastMonth]) });
  const photos = [1, 2].map(n => ({ id: `00000000-0000-4000-8000-00000000000${n}`, backupId: `00000000-0000-4000-8000-00000000000${n}`,
    date: day.today, contentType: "image/jpeg", width: 1, height: 1, createdAt: n, url: "fixture" }));
  const bundle = await globalThis.LifeLedgerMediaBackup.createBundle(full, photos,
    async () => new Response(JPEG, { headers: { "content-type": "image/jpeg" } }));
  const media = Buffer.from(await bundle.arrayBuffer());
  return {
    "j2-three-habits.json": JSON.stringify(backup({ habits, logs })),
    "j9-one-entry.json": JSON.stringify(backup({ habits: [], ledger: ledger([day.today]) })),
    "j12-full.llmedia": media,
    "j12-truncated.llmedia": media.subarray(0, media.length >> 1),
  };
}

export async function write(today, folder) {
  await mkdir(folder, { recursive: true });
  const files = await fixtures(today);
  for (const [name, contents] of Object.entries(files)) await writeFile(join(folder, name), contents);
  return Object.keys(files).map(name => join(folder, name));
}

export async function push(adb = process.env.ADB || "adb") {
  const run = (...args) => execFileSync(adb, args, { encoding: "utf8" }).trim();
  const today = run("shell", "date", "+%F");
  for (const file of await write(today, await mkdtemp(join(tmpdir(), "ll-fixtures-")))) run("push", file, "/sdcard/Download/");
  return today;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [first, folder] = process.argv.slice(2);
  if (first === "push") console.log(`pushed fixtures for ${await push()}`);
  else if (folder) console.log((await write(first, folder)).join("\n"));
  else throw new Error("usage: android-fixtures.mjs <YYYY-MM-DD> <folder> | push");
}
