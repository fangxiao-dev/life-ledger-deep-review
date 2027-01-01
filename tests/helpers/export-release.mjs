// Run with --expose-gc (tests/media-export-memory.test.mjs): exports twelve day photos and prints, for each way a file
// can go, the most of the files handed out earlier that were still in memory when a later one was read.
import { writeSync } from "node:fs";
import * as coreBackup from "../../core/backup.js";
import { pageState } from "../../ui/page.js";
import { exportMediaBackup } from "../../ui/media-export.js";
import { privateFiles } from "./private-files.mjs";

globalThis.window = globalThis;
await import("../../core/media-backup.js");
globalThis.LifeLedgerCore = { backup: coreBackup, i18n: { translate: (_, path) => path } };
privateFiles();

const backup = { format: "life-ledger-backup", schemaVersion: 5, scope: "month", data: {}, range: { scope: "month", start: "2026-08-01", end: "2026-08-31" } };
const bridge = {
  rawBytes: true, pickExport: async () => ({ uri: 1 }), openWrite: async () => ({ handle: 1 }), writeChunk: async () => {},
  closeWrite: async (_, crc) => ({ checksum: String(crc >>> 0) }), abortWrite: async () => {},
};
const blob = () => new Blob([new Uint8Array(1000)]);

// bytes: this browser's day photos; download: the cloud's; native: the Mac app's and Android's save window.
const result = {};
for (const way of ["bytes", "download", "native"]) {
  const handed = [];
  let most = 0, finished = false;
  const hand = async make => {
    await new Promise(done => setImmediate(done)); // a WeakRef holds its target until the turn ends
    globalThis.gc();
    most = Math.max(most, handed.filter(ref => ref.deref()).length);
    const value = make();
    handed.push(new WeakRef(value));
    return value;
  };
  pageState.photoMemories = {
    listEntries: async () => Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, backupId: `p${i}`, date: "2026-08-12", contentType: "image/jpeg", size: 1000 })),
    readPhoto: () => hand(blob),
    readPhotoData: () => hand(way === "download" ? blob : () => new ArrayBuffer(1000)),
  };
  await exportMediaBackup(backup, { signal: new AbortController().signal, say() {} }, { bridge: way === "native" ? bridge : null, download: () => { finished = true; } });
  result[way] = { most, read: handed.length, finished: finished || way === "native" };
}
writeSync(1, JSON.stringify(result));
process.exit(0); // the toast and the temporary file have timers
