// Every place the app keeps something on a device is registered here: in the complete backup, left out of it (and the
// export says so where it matters), or only technical. A new key or database fails this test until it is sorted.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { BACKUP_PREFERENCE_FIELDS } from "../core/preferences.js";

const IN_BUNDLE = [
  ...BACKUP_PREFERENCE_FIELDS.map(field => field.key),
  // Records.
  "life-ledger-v1", "life-ledger-preview-demo-showcase-v1", "life-ledger-store",
  // Media.
  "life-ledger-photos", "life-ledger-wall", "life-ledger-wall-2", "life-ledger-wall-3", "life-ledger-wall${suffix}${ns}",
  "life-ledger-insights", "life-ledger-splash-media${globalThis.LifeLedgerStorageSuffix || ",
];
const LEFT_OUT = [
  // AI keys, addresses, models and consent; the cloud address; a running focus session.
  "ll-device-", "ll-device-deepseek-key", "ll-device-ai-endpoint", "ll-device-ai-model", "ll-device-ai-auto-consent-v1",
  "life-ledger-cloud-url", "life-ledger-focus-active", "life-ledger-focus-break",
  // Copies for undoing a restore, for sync conflicts and of earlier records.
  "life-ledger-restore-safety-v1", "life-ledger-restore-safety-v1-history", "life-ledger-restore-safety-v1-demo-showcase-v1",
  "life-ledger-restore-safety-v1-demo-showcase-v1-history", "life-ledger-sync-conflict-v1", "life-ledger-earlier-records",
  // How things are looked at.
  "life-ledger-money-accounts", "life-ledger-history-year", "life-ledger-insights-layout",
];
const TECHNICAL = [
  // Caches, sync bookkeeping, one-time marks.
  "life-ledger-export", "life-ledger-pwa-2.3.10", "life-ledger-weather-cache", "life-ledger-store-v1", "life-ledger-sync-base-v1",
  "life-ledger-sync-base-v1-local", "life-ledger-sync-conflict-storage-block-v1", "life-ledger-local-edition",
  "life-ledger-web-today-cards-v3", "life-ledger-today-cards-onboarding-dismissed", "life-ledger-notice-after-reload",
  "life-ledger-clearing", "life-ledger-clearing-demo-showcase-v1", "life-ledger-clearing-${SAMPLE}",
  "life-ledger-demo-dismissed-v1", "life-ledger-preview-${SAMPLE}-dismissed", "life-ledger-preview-${DEMO_PREVIEW_ID}",
  "life-ledger-preview-${DEMO_PREVIEW_ID}-dismissed", "life-ledger-wall-demo-seeded",
  // Not storage: prefixes, events, element and file names, file formats.
  "life-ledger", "life-ledger-", "life-ledger-rendered", "life-ledger-reminder-test", "life-ledger-reminder-${isoDate(new Date())}",
  "life-ledger-focus-${session.id}", "life-ledger-backup", "life-ledger-media-backup", "life-ledger-backup-${scope}-${backup.range.start || ",
  "life-ledger-conflict-backup-${isoDate(new Date())}.json", "life-ledger-conflict-backup-${y}-${m}-${d}.json",
  "life-ledger-${date}.${blob.type === ", "life-ledger-${start ? ",
];
// What indexedDB.open() and getDirectoryHandle() are given, where it is not one of the names above written out.
const OPENED_BY = ["name", "name + ns", "DB_NAME", "FOLDER"];

const root = new URL("../", import.meta.url);
const sources = ["core", "ui", "public", "desktop/mac"].flatMap(dir => readdirSync(new URL(dir, root), { recursive: dir === "ui" })
  .filter(name => /\.(js|jsx|html)$/.test(name) && !(dir === "public" && (name === "core.js" || name.startsWith("ui"))))
  .map(name => [`${dir}/${name}`.replaceAll("\\", "/"), readFileSync(new URL(`${dir}/${name.replaceAll("\\", "/")}`, root), "utf8")]));
// Files of the private file system are named at run time: by this prefix.
const FILE_PREFIX = "export-";
const known = new Set([...IN_BUNDLE, ...LEFT_OUT, ...TECHNICAL]);

test("every storage name in the sources is registered", () => {
  const unknown = [];
  for (const [file, text] of sources) {
    // The literal from its opening quote to the next quote.
    for (const [, name] of text.matchAll(/["'`]((?:life-ledger|ll-device-)[^"'`]*)["'`]/g)) if (!known.has(name)) unknown.push(`${file}: ${name}`);
    for (const [, argument] of text.matchAll(/(?:indexedDB\.open|getDirectoryHandle)\(([^,)]+)/g)) {
      if (!/^["'`]life-ledger/.test(argument) && !OPENED_BY.includes(argument.trim())) unknown.push(`${file}: opens ${argument}`);
    }
    // The name is written out, or is a const of the same file.
    for (const [, argument] of text.matchAll(/getFileHandle\(([^,)]+)/g)) {
      const value = /^["'`]/.test(argument) ? argument : new RegExp(`const ${argument.trim()} = (["'\`][^\\n;]*)`).exec(text)?.[1];
      if (!value?.slice(1).startsWith(FILE_PREFIX)) unknown.push(`${file}: names a file ${argument}`);
    }
    for (const [, key] of text.matchAll(/(?:localStorage|sessionStorage|stateStorage)\.setItem\(["'`]([^"'`]*)/g)) {
      if (!/^(life-ledger|ll-device-)/.test(key)) unknown.push(`${file}: writes ${key}`);
    }
  }
  assert.deepEqual(unknown, []);
});

test("a name sits in one list only", () => {
  assert.equal(known.size, IN_BUNDLE.length + LEFT_OUT.length + TECHNICAL.length);
});
