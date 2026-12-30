// First start of the Android app. Before any script that could write runs, the stored record decides:
// none → the welcome screens; readable → the app; unreadable → stop and offer a reload, writing nothing.
// After a choice on the welcome screens the page reloads, so the app starts exactly as it does for an existing user.
import React, { useRef, useState } from "react";
import { ConfirmDialog } from "../kit/ConfirmDialog.jsx";
import { Button } from "react-aria-components";
import { WelcomeIntro, WelcomeStart } from "./Welcome.jsx";
import { welcomeText } from "./welcome-text.js";
import { submit } from "./submit.js";
import { pageState } from "../page.js";
import { initRuntime } from "../runtime.js";
import { init as initBackup, clearImportSelection, previewImportFile, previewAndroidImport, restorePendingImport } from "../backup.js";
import { initPhotoMemories } from "../today-actions.js";

// core/config.js STORAGE_KEY; the data core is not loaded when this is read.
const RECORD_KEY = "life-ledger-v1";

export function recordVerdict(storage) {
  let raw;
  try { raw = storage.getItem(RECORD_KEY); } catch { return "broken"; }
  // Without IndexedDB the records may be there and out of reach: never treat that as a new user.
  if (raw == null) return storage.backend === "indexeddb" ? "new" : "broken";
  try { return Array.isArray(JSON.parse(raw)?.habits) ? "existing" : "broken"; } catch { return "broken"; }
}

const language = () => {
  const stored = localStorage.getItem("life-ledger-language");
  if (stored in welcomeText && localStorage.getItem("life-ledger-language-preference-set") !== "false") return stored;
  const system = String(navigator.language || "").slice(0, 2).toLowerCase();
  return system in welcomeText ? system : "en";
};

let welcoming = false;
let coreReady;
const ready = new Promise(resolve => { coreReady = resolve; });

export const firstRun = {
  welcoming: () => welcoming,
  mount(mountRoot, App) {
    // Read by core/config.js: no starter habits on Android.
    globalThis.LifeLedgerBlankStart = true;
    const verdict = recordVerdict(window.LifeLedgerStateStore);
    if (verdict === "existing") return void mountRoot(App);
    document.documentElement.lang = language();
    if (verdict === "new") {
      welcoming = true;
      return void mountRoot(FirstRun);
    }
    mountRoot(Unreadable);
    // The loader fakes readyState "loading" until its last script; left like that the page never comes to rest.
    delete document.readyState;
    return new Promise(() => {}); // no further script is loaded
  },
  // In place of the app's start-up: only what saving a first record and reading a backup need.
  runtime() {
    initRuntime();
    initBackup();
    initPhotoMemories();
    coreReady();
  },
};

export function Unreadable() {
  const lang = language(), t = welcomeText[lang];
  return (
    <main className="welcome welcome-reload" lang={lang}>
      <p role="alert">{t.unreadable}</p>
      <Button className="welcome-button welcome-primary" onPress={() => location.reload()}>{t.reload}</Button>
    </main>
  );
}

// Stores the first record through the one commit entry, which leaves no record behind when that fails.
async function firstRecord(key, records) {
  const { config } = window.LifeLedgerCore;
  const result = await submit(key, data => {
    const next = config.cloneData(records(data));
    for (const name of Object.keys(data)) delete data[name];
    Object.assign(data, next);
  });
  return result.ok;
}
const withLedger = (records, lang) => ({ ...records, ledger: records.ledger ?? window.LifeLedgerLedger.normalize(undefined, { lang }) });

function FirstRun() {
  const lang = language(), t = welcomeText[lang];
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState(null);
  const file = useRef(null);
  const busy = useRef(false);
  const once = async task => {
    if (busy.current) return;
    busy.current = true;
    setNotice("");
    try {
      await ready;
      await task();
    } catch (error) {
      console.error("Life Ledger: first start failed", error);
      setNotice(t.failed);
    } finally {
      busy.current = false;
    }
  };

  const start = () => once(async () => {
    if (await firstRecord("first-start", data => withLedger(data, lang))) location.reload();
    else setNotice(t.failed);
  });

  const picked = () => {
    const view = pageState.backupImportView;
    if (view?.error) setNotice(view.error);
    else if (view) setPreview(view);
    else setNotice(t.cancelled);
  };
  const choose = () => {
    if (window.LifeLedgerAndroidBackup?.pickImport) void once(async () => { await previewAndroidImport(); picked(); });
    else file.current.click();
  };
  const readFile = event => {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    void once(async () => { await previewImportFile(chosen); picked(); });
  };
  const cancel = () => {
    clearImportSelection();
    setPreview(null);
    setNotice(t.cancelled);
  };
  const confirm = () => {
    setPreview(null);
    void once(async () => {
      const commit = records => firstRecord("first-import", () => withLedger(records, lang));
      const result = await restorePendingImport({ commit });
      if (result?.ok) location.reload();
      else setNotice(result?.message || t.failed);
    });
  };

  return (
    <>
      {page === 1
        ? <WelcomeIntro lang={lang} onContinue={() => { setNotice(""); setPage(2); }} onSkip={start} notice={notice} />
        : <WelcomeStart lang={lang} onStart={start} onImport={choose} onBack={() => { setNotice(""); setPage(1); }} notice={notice} />}
      <input type="file" id="firstRunFile" hidden ref={file} accept="application/json,.json,application/x-life-ledger-media,.llmedia" onChange={readFile} />
      <ConfirmDialog open={Boolean(preview)} title={t.confirmTitle} body={preview ? `${preview.name} · ${preview.summary}` : ""}
        confirm={t.confirm} cancel={t.cancel} onConfirm={confirm} onCancel={cancel} />
    </>
  );
}
