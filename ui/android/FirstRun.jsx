// First start of the Android app. Before any script that could write runs, the stored record decides:
// none → the welcome screens; readable → the app; unreadable → stop and offer a reload, writing nothing.
// After a choice on the welcome screens the page reloads, so the app starts exactly as it does for an existing user.
import React, { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../kit/ConfirmDialog.jsx";
import { Button } from "react-aria-components";
import { WelcomeIntro, WelcomeStart } from "./Welcome.jsx";
import { welcomeText } from "./welcome-text.js";
import { submit } from "./submit.js";
import { clearDrafts } from "./drafts.js";
import { pageState } from "../page.js";
import { initRuntime } from "../runtime.js";
import { init as initBackup, clearImportSelection, previewImportFile, previewAndroidImport } from "../backup.js";
import { restoreOnFirstStart } from "../restore-records.js";
import { clearPending, finishClear } from "../replace-records.js";
import { initPhotoMemories } from "../today-actions.js";
import { finishPendingWipe } from "../demo.js";
import { localStore } from "../photo-media.js";
import { registerBackLayer, useBackLayer } from "../back-layers.js";
import { bindAndroidBack } from "../android-back.js";

// core/config.js STORAGE_KEY; the data core is not loaded when this is read.
const RECORD_KEY = "life-ledger-v1";

export function recordVerdict(storage) {
  // The store did not open (spec 2.2): stop, even when an old copy of the records is still in localStorage.
  if (storage.backend !== "indexeddb") return "broken";
  let raw;
  try { raw = storage.getItem(RECORD_KEY); } catch { return "broken"; }
  if (raw == null) return "new";
  try { return Array.isArray(JSON.parse(raw)?.habits) ? "existing" : "broken"; } catch { return "broken"; }
}

// The ids of the photos that were here before the first import of these welcome screens. Kept on the device, so
// that an import cut off by a kill is cleaned up too.
const PHOTOS_BEFORE = "life-ledger-android-photos-before-import";
const setPref = (key, value) => window.LifeLedgerCore.devicePrefs.setPref(key, value);
async function markPhotos() {
  if (localStorage.getItem(PHOTOS_BEFORE) == null) setPref(PHOTOS_BEFORE, JSON.stringify(await localStore().ids()));
}
// Starting empty: the photos a failed import wrote go, the ones from before stay.
async function dropImportedPhotos() {
  const before = JSON.parse(localStorage.getItem(PHOTOS_BEFORE) || "null");
  if (!before) return;
  const store = localStore();
  for (const id of await store.ids()) if (!before.includes(id)) await store.remove(id);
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
    // The hidden sample route (release screenshots, spec 6) has its own storage key and no first run: it opens as on
    // Web, with the starter habits its fictional records are built from, and never touches the user's record.
    const sample = new URLSearchParams(location.search).get("local-preview") === "demo-showcase-v1";
    // Read by core/config.js: no starter habits on Android.
    globalThis.LifeLedgerBlankStart = !sample;
    const verdict = recordVerdict(window.LifeLedgerStateStore);
    if (verdict === "existing" || (sample && verdict === "new")) return void mountRoot(App);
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
  async runtime() {
    // "Clear this device" reloads into here and ends before anything is stored: at a later start it would take the
    // photos of a first import along with its other stores.
    if (clearPending()) await finishClear();
    initRuntime();
    initBackup();
    finishPendingWipe();
    // No record: a new install, or one cleared in Settings (which reloads into here). No draft may outlive its records.
    draftsCleared = clearDrafts();
    initPhotoMemories();
    bindAndroidBack(); // the app binds it with its page events, which do not run here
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
let draftsCleared; // set as the welcome page starts; answers within 5 seconds
async function firstRecord(key, records) {
  // A device that will not clear the old drafts gets a second try, then starts all the same: nothing may keep the app
  // from being used.
  if (!await draftsCleared) await clearDrafts();
  const { config, store } = window.LifeLedgerCore;
  const result = await submit(key, data => {
    const next = config.cloneData(records(data));
    next.meta = { ...data.meta, ...next.meta }; // a backup carries no meta (starterPackVersion)
    // Replaced as a whole, not copied key by key: what a file brings is not an edit made now. `data` is gone after this.
    store.replaceState(next);
  });
  return result.ok;
}
const withLedger = (records, lang) => ({ ...records, ledger: records.ledger ?? window.LifeLedgerLedger.normalize(undefined, { lang }) });

function FirstRun() {
  const lang = language(), t = welcomeText[lang];
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState(null);
  const [progress, setProgress] = useState(""); // what an import is doing: "", "reading" or "importing"
  const working = Boolean(progress);
  const file = useRef(null);
  const busy = useRef(false);
  // System Back: screen 2 returns to screen 1; screen 1 registers nothing and leaves the app.
  const back = () => { setNotice(""); setPage(1); };
  useBackLayer("page", page === 2, back);
  // While a backup is read or imported, system Back does nothing: going back to screen 1 would look like cancelling it. The layer
  // is registered anew each time, so that the controller does not take the unanswered close for a stuck layer.
  useEffect(() => {
    if (!working) return undefined;
    let drop;
    const hold = () => { drop = registerBackLayer("dialog", () => { drop(); hold(); }); };
    hold();
    return () => drop();
  }, [working]);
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
    await dropImportedPhotos();
    if (!await firstRecord("first-start", data => withLedger(data, lang))) return setNotice(t.failed);
    setPref(PHOTOS_BEFORE, null);
    location.reload();
  });

  const picked = () => {
    const view = pageState.backupImportView;
    if (view?.error) setNotice(view.error);
    else if (view) setPreview(view);
    else setNotice(t.cancelled);
  };
  // Reading and checking a chosen file takes a while on a big backup: say so until the answer is there.
  const look = async read => {
    try { await read(); } finally { setProgress(""); }
    picked();
  };
  const choose = () => {
    // The native picker is part of the call: "reading" starts once it has answered with a file.
    if (window.LifeLedgerAndroidBackup?.pickImport) void once(() => look(() => previewAndroidImport(() => setProgress("reading"))));
    else if (window.__TAURI__) setNotice(t.noBridge); // the app without its native file bridge (spec 5)
    else file.current.click(); // a plain browser: the tests
  };
  const readFile = event => {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    void once(() => look(async () => {
      if (chosen) setProgress("reading");
      await previewImportFile(chosen);
    }));
  };
  const cancel = () => {
    clearImportSelection();
    setPreview(null);
    setNotice(t.cancelled);
  };
  const confirm = () => {
    setPreview(null);
    setProgress("importing");
    void once(async () => {
      const commit = records => firstRecord("first-import", () => withLedger(records, lang));
      // What an earlier, failed import wrote goes first: another backup must not inherit it.
      await markPhotos().then(dropImportedPhotos);
      const result = await restoreOnFirstStart({ commit, unsaved: t.unsaved });
      if (!result?.ok) return setNotice(result?.message || t.failed);
      setPref(PHOTOS_BEFORE, null);
      location.reload();
      await new Promise(() => {}); // stays "importing" until the page is gone
    }).finally(() => setProgress(""));
  };

  return (
    <>
      {page === 1
        ? <WelcomeIntro lang={lang} onContinue={() => { setNotice(""); setPage(2); }} onSkip={start} notice={notice} />
        : <WelcomeStart lang={lang} onStart={start} onImport={choose} onBack={back} notice={notice} progress={progress ? t[progress] : ""} />}
      <input type="file" id="firstRunFile" hidden ref={file} accept="application/json,.json,application/x-life-ledger-media,.llmedia" onChange={readFile} />
      <ConfirmDialog open={Boolean(preview)} title={t.confirmTitle} body={preview ? `${preview.name} · ${preview.summary}` : ""}
        confirm={t.confirm} cancel={t.cancel} onConfirm={confirm} onCancel={cancel} />
    </>
  );
}
