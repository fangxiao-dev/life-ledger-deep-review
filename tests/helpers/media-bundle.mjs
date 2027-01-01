// Fictional media bundles for the browser tests, written by the shipped core/media-backup.js.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = {};
vm.runInNewContext(readFileSync(new URL("../../core/media-backup.js", import.meta.url), "utf8"), { window: root, TextEncoder, TextDecoder, Blob, Uint8Array, DataView, JSON, Error, Date });

export const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const hash = data => createHash("sha256").update(data).digest("hex");
// The first bytes say the type, as the hosted edition's server checks.
const HEADS = { "image/jpeg": [0xff, 0xd8, 0xff], "image/png": [0x89, 0x50, 0x4e, 0x47], "video/mp4": [0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70], "audio/mpeg": [0x49, 0x44, 0x33] };
export const media = (type, seed, length = 3000) => Uint8Array.from({ length }, (_, i) => HEADS[type][i] ?? (i * 31 + seed) % 256);

export const dayPhoto = (n, more) => ({ id: `p${n}`, backupId: `local-abc-${n}`, date: "2026-08-12", contentType: "image/jpeg", width: 8, height: 6, createdAt: 100 + n, content: media("image/jpeg", n), ...more });
export const wallItem = (n, wall = "wall", more) => ({ id: uuid(n), date: "__wall__", wall, name: `w${n}.jpg`, contentType: "image/jpeg", createdAt: 200 + n, x: 10, y: 90, content: media("image/jpeg", n), ...more });

export const BACKUP = { format: "life-ledger-backup", schemaVersion: 4, scope: "all", exportedAt: "2026-12-30T12:00:00.000Z", data: { habits: [], logs: { "2026-02-02": { completed: [], note: "restored" } } } };

export async function bundle(items, missing) {
  const blob = await root.LifeLedgerMediaBackup.createBundle(BACKUP, items.map(({ content, ...item }) => ({ ...item, url: item.id + item.wall })),
    async url => { const item = items.find(other => other.id + other.wall === url); return new Response(new Blob([item.content], { type: item.contentType })); }, missing);
  return Buffer.from(await blob.arrayBuffer());
}
export const bundleFile = async (items, missing) => ({ name: "example.llmedia", mimeType: "application/octet-stream", buffer: await bundle(items, missing) });
// An exported file read back with the shipped reader: its manifest and every item with the hash of its bytes.
export async function opened(buffer) {
  const { manifest, entries } = await root.LifeLedgerMediaBackup.parseBundle(new Blob([buffer]));
  const items = [];
  for (const { photo, blob } of entries) items.push({ ...photo, hash: hash(new Uint8Array(await blob.arrayBuffer())) });
  return { manifest, items };
}
