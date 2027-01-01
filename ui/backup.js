// Moved from ui/legacy/18-backup.js (the old public/app.js): export, picking and checking a file, conflict copies.
// Restoring and undoing: ui/restore-records.js.
import { readData } from "./data-store.js";
import { tr } from "./i18n.js";
import { $$, $ } from "./runtime.js";
import { pageState } from "./page.js";
import { showToast } from "./toast-store.js";
import { pulseModalDialog } from "./page-render.js";
import { isoDate } from "../core/model.js";
import { setSaveMode, pullCloudState, syncConflictRecordOptions } from "./data-bridge.js";
import { cancelExport, clearExports, startExport, sweepExports } from "./export-temp.js";
import { exportErrorText, exportMediaBackup, signedOut } from "./media-export.js";
let backupCore, importedPayload;
export function refreshConflictRecoveryVisibility() {
  window.LifeLedgerViews.render("backupDialog");
}
export function downloadStoredConflictRecovery() {
  const record = pageState.readSyncConflictRecord(pageState.stateStorage, syncConflictRecordOptions());
  const fallback = pageState.conflictRecoveryStorageFallbackActive(record, pageState.cloudProvider, localStorage, sessionStorage);
  if (fallback) {
    try {
      const backup = createBackupFile("all");
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      triggerFileDownload(blob, `life-ledger-conflict-backup-${isoDate(new Date())}.json`);
      pageState.clearSyncConflictStorageBlock(localStorage, sessionStorage);
      refreshConflictRecoveryVisibility();
      void pullCloudState();
      showToast(tr("backup.conflictDownloaded"));
    } catch (error) {
      console.warn("Conflict storage fallback download failed", error);
      setSaveMode("", tr("save.conflictStorageFailed"));
    }
    return;
  }
  if (!record) {
    refreshConflictRecoveryVisibility();
    return;
  }
  const blob = new Blob([JSON.stringify(record.backup, null, 2)], { type: "application/json" });
  triggerFileDownload(blob, pageState.conflictRecoveryDownloadName(record));
  showToast(tr("backup.conflictDownloaded"));
}
export async function dismissStoredConflictRecovery() {
  const record = pageState.readSyncConflictRecord(pageState.stateStorage, syncConflictRecordOptions());
  if (!record) {
    refreshConflictRecoveryVisibility();
    return;
  }
  if (!await window.appConfirm(tr("backup.conflictDismissConfirm"))) return;
  pageState.clearSyncConflictRecord(pageState.stateStorage);
  refreshConflictRecoveryVisibility();
}
export function openBackupDialog(tab = "export") {
  clearImportSelection();
  pageState.backupTab = tab === "import" ? "import" : "export";
  window.LifeLedgerViews.render("backupOpen");
  pulseModalDialog($("#exportDialog"));
  $("#exportDialog").showModal();
}
// Settings codec and restore safety snapshot: core/preferences.js.

// Backup files (export, validation, merge, native file bridges): core/backup.js.

const createBackupFile = (scope, range = {}) => backupCore.createBackup(scope, { ...range, state: readData(), lang: pageState.currentLang });

// The chunked file bridge in use: the Mac app's, else Android's.
export const chunkBridge = () => pageState.desktopBridge?.chunks || window.LifeLedgerAndroidBackup;

const androidReadSource = uri => backupCore.androidReadSource(chunkBridge(), uri);

const androidWriteSink = uri => backupCore.androidWriteSink(chunkBridge(), uri, window.LifeLedgerMediaBackup.STREAM_CHUNK_BYTES);

export function triggerFileDownload(blob, filename) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  // WebKit may cancel a download when a Blob URL is revoked immediately.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export async function exportAndroidJsonBackup(backup, filename) {
  const picked = await window.LifeLedgerAndroidBackup.pickExport(filename, "application/json");
  if (picked?.cancelled || !picked?.uri) return;
  const sink = await androidWriteSink(picked.uri);
  try {
    await sink.write(new TextEncoder().encode(JSON.stringify(backup, null, 2)));
    await sink.close();
    showToast(tr("toast.exported"));
  } finally {
    await sink.close().catch(() => {});
  }
}
export async function saveBackupBlob(blob, filename) {
  if (!pageState.desktopNativeBackup) {
    triggerFileDownload(blob, filename);
    showToast(tr("toast.exported"));
    return;
  }
  if (blob.type !== "application/json" && !filename.endsWith(".json")) {
    triggerFileDownload(blob, filename);
    showToast(tr("toast.exported"));
    return;
  }
  const contents = await blob.text();
  const result = await pageState.desktopBridge.saveBackupJson({ filename, contents });
  if (!result?.cancelled) showToast(tr("toast.exported"));
}
export { cancelExport };
// Export from the dialog: { scope, month, date, includePhotos }. say(text) shows the progress of a media export.
export async function exportBackup({ scope, month, date, includePhotos }, say = () => {}) {
  const run = { signal: includePhotos ? startExport().signal : undefined, say };
  try {
    // What is left over goes before the next export.
    await sweepExports().catch(error => console.warn("Temporary export files were not all removed", error));
    const backup = createBackupFile(scope, { month, date });
    if (includePhotos) {
      if (scope !== "month" && scope !== "all") throw new Error("photo-backup-month-only");
      const native = pageState.androidNativeBackup || pageState.desktopNativeBackup;
      await exportMediaBackup(backup, run, { bridge: native ? chunkBridge() : null, download: triggerFileDownload });
    } else {
      const filename = `life-ledger-backup-${scope}-${backup.range.start || "all"}-${isoDate(new Date())}.json`;
      if (pageState.androidNativeBackup) {
        await exportAndroidJsonBackup(backup, filename);
      } else {
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
        await saveBackupBlob(blob, filename);
      }
    }
  } catch (error) {
    // A cancelled export says nothing, except that the sign-in expired, and about a file it could not take back.
    if (run.signal?.aborted) {
      const said = [run.signal.reason === "signed-out" && tr("backup.exportSignedOut"), run.incomplete && tr("backup.exportIncomplete")].filter(Boolean);
      if (said.length) void window.appAlert(said.join("\n"));
      return;
    }
    console.warn("Backup export failed", error);
    // Noticed here before the sync does: an earlier download's temporary file goes too.
    if (includePhotos && signedOut(error)) void clearExports().catch(failed => console.warn("Temporary export files were not all removed", failed));
    const why = error?.message === "photo-backup-month-only" ? tr("backup.mediaOnlyMonth")
      : error?.message === "invalid-month" ? tr("backup.monthInvalid")
      // The Mac bridge rejects with a plain string, not an Error.
      : includePhotos ? exportErrorText(error)
      : String(error?.message || error).includes("disk-full") ? tr("backup.diskFull") : tr("backup.exportStopped");
    void window.appAlert(run.incomplete ? `${why}\n${tr("backup.exportIncomplete")}` : why);
  }
}

export function importStats(candidate) {
  const date = candidate.exportedAt && !Number.isNaN(Date.parse(candidate.exportedAt))
    ? new Intl.DateTimeFormat(pageState.i18n[pageState.currentLang].locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(candidate.exportedAt))
    : tr("backup.legacy");
  return tr("backup.summary", {
    scope: candidate.scope === "all" ? tr("backup.scopeAll") : tr("backup.scopePartial"),
    habits: candidate.data.habits.length,
    days: backupCore.importDayCount(candidate),
    date,
  });
}
// "<text>: day photos: 2 · …" for the counts above zero, or "".
export function kindsLine(key, counts) {
  const list = Object.entries(counts).filter(([, n]) => n).map(([kind, n]) => tr(`backup.kinds.${kind}`, { n }));
  return list.length ? tr(key, { list: list.join(" · ") }) : "";
}
// What a media backup holds, by kind, and what it says it could not take along.
function mediaContents(manifest) {
  if (!manifest) return [];
  const held = { day: 0, wall: 0, insight: 0, splash: 0 };
  for (const photo of manifest.photos) {
    held[photo.date === "__wall__" ? "wall" : photo.date === "__insight__" ? "insight" : window.LifeLedgerMediaBackup.isSplashEntry(photo) ? "splash" : "day"] += 1;
  }
  return [kindsLine("backup.mediaHolds", held), kindsLine("backup.mediaLacks", manifest.missing || {})].filter(Boolean);
}
// The picked backup (pendingImport / pendingMediaImport) and what the dialog shows for it (backupImportView).
export function showImportPreview(candidate, media, name, badge) {
  pageState.pendingImport = candidate;
  pageState.pendingMediaImport = media;
  pageState.backupImportView = { name, badge, summary: importStats(candidate), contents: mediaContents(media?.manifest) };
  window.LifeLedgerViews.render("backupDialog");
}
export function showImportError(message) {
  pageState.backupImportView = { error: message };
  window.LifeLedgerViews.render("backupDialog");
}
export function clearImportSelection() {
  pageState.pendingImport = null;
  pageState.pendingMediaImport = null;
  pageState.backupImportView = null;
  if ($("#importFile")) $("#importFile").value = "";
  window.LifeLedgerViews.render("backupDialog");
}
const isNewer = error => ["unsupported-backup-version", "unsupported-media-version"].includes(error?.message);
export async function previewImportFile(file) {
  clearImportSelection();
  if (!file) return;
  const mediaBundle = await window.LifeLedgerMediaBackup?.isBundle(file).catch(() => false);
  if (!mediaBundle && file.size > pageState.MAX_IMPORT_BYTES) {
    showImportError(tr("backup.tooLarge"));
    return;
  }
  try {
    const media = mediaBundle ? await window.LifeLedgerMediaBackup.parseBundle(file) : null;
    if (media && !pageState.photosEnabled) throw new Error("media-cloud-only");
    const candidate = importedPayload(media ? media.manifest.backup : JSON.parse(await file.text()));
    showImportPreview(candidate, media, file.name, media ? "MEDIA" : "JSON");
  } catch (error) {
    console.warn("Backup validation failed", error);
    showImportError(tr(isNewer(error) ? "backup.newerVersion" : mediaBundle ? "backup.mediaInvalid" : "backup.invalid"));
  }
}
// "Choose backup file": Android and Mac use their native pickers, the web the hidden file input.
export async function chooseBackupFile(input) {
  if (pageState.androidNativeBackup || pageState.desktopNativeBackup) {
    await previewAndroidImport();
    return;
  }
  input.click();
}
export async function previewAndroidImport() {
  clearImportSelection();
  const mac = Boolean(pageState.desktopBridge);
  // By name on the Mac, whose picker offers two extensions (an Android document may have none), or by content.
  let bundle = false;
  try {
    const picked = await chunkBridge().pickImport();
    if (picked?.cancelled || !picked?.uri) return;
    const name = picked.displayName || "life-ledger-backup";
    bundle = mac && /\.llmedia$/i.test(name);
    const source = await androidReadSource(picked.uri);
    let manifest = null;
    try {
      // Only the manifest: the whole file is checked when it is restored, before the first write.
      manifest = await window.LifeLedgerMediaBackup.parseBundleManifest(source, source.length);
    } catch (error) {
      bundle ||= Boolean(error?.inBundle);
      if (bundle) throw error; // a bad bundle is a bad bundle, not a JSON file
      manifest = null;
    } finally {
      await source?.close().catch(() => {});
    }
    if (manifest) {
      if (!pageState.photosEnabled) throw new Error("media-cloud-only");
      showImportPreview(importedPayload(manifest.backup), { manifest, androidUri: picked.uri, androidImport: true }, name, "MEDIA");
      return;
    }
    const jsonSource = await androidReadSource(picked.uri);
    let contents;
    try {
      contents = await backupCore.readTextSource(jsonSource);
    } finally {
      await jsonSource.close().catch(() => {});
    }
    showImportPreview(importedPayload(JSON.parse(contents)), null, name, "JSON");
  } catch (error) {
    // The Mac bridge rejects with a plain string, not an Error (M7-18).
    const message = String(error?.message || (mac && error) || "");
    if (message.includes("backup-cancelled")) return;
    console.warn("Native backup import failed", error);
    showImportError(tr(isNewer(error) ? "backup.newerVersion" : message.includes("too-large") ? "backup.tooLarge" : bundle ? "backup.mediaInvalid" : "backup.invalid"));
  }
}
export async function installApp() {
  if (!pageState.deferredInstallPrompt) {
    showToast(tr("pwa.manual"));
    return;
  }
  pageState.deferredInstallPrompt.prompt();
  await pageState.deferredInstallPrompt.userChoice;
  pageState.deferredInstallPrompt = null;
  $$('[data-install-app]').forEach(button => {
    button.classList.remove("ready");
    button.setAttribute("title", tr("pwa.install"));
  });
}

export function init() {
  backupCore = window.LifeLedgerCore.backup;
  ({ importedPayload } = backupCore);
}
