// Previews of the mood and habits section (?screen=mood&state=...) and of the photo control alone
// (?screen=photos&count=0..3). Fictional data; nothing is saved. window.__changes records what was reported.
import React, { useState } from "react";
import { BottomSheet } from "../../ui/kit/BottomSheet.jsx";
import { Pill } from "../../ui/kit/Pill.jsx";
import { MoodEntry } from "../../ui/android/capture/MoodEntry.jsx";
import { moodText } from "../../ui/android/capture/mood-text.js";
import { PhotoControl } from "../../ui/android/shared/PhotoControl.jsx";

const TODAY = "2026-11-25";
const picture = (a, b) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="${a}"/><circle cx="170" cy="150" r="90" fill="${b}"/><path d="M0 420 250 220l150 120 90-80 150 160z" fill="${b}"/></svg>`)}`;
const PHOTOS = [["#8fb7c9", "#f4d37a"], ["#b9d3b0", "#4f7d63"], ["#e7c2b4", "#8a5b7a"]].map(([a, b], i) => ({ id: `p${i + 1}`, url: picture(a, b), x: 50, y: 50, fit: "cover" }));
const HABITS = {
  zh: ["阅读 20 分钟", "23:30 前睡", "运动", "饮水", "深度工作", "德语词", "冥想"],
  en: ["Read 20 minutes", "In bed by 23:30", "Exercise", "Water", "Deep work", "German words", "Meditate"],
  de: ["20 Minuten lesen", "Bis 23:30 ins Bett", "Bewegung", "Wasser trinken", "Konzentriert arbeiten", "Deutschvokabeln", "Meditieren"],
};
const ICONS = ["book", "moon", "dumbbell", "droplets", "brain", "pen", "timer"];
const DONE = ["h2", "h3", "h4", "h5", "h6"];
const NOTE = { zh: "深秋雨后在图书馆写完了第一章，顺路喝了杯手冲。", en: "Finished chapter one at the library after the rain, then had a coffee.", de: "Nach dem Regen in der Bibliothek Kapitel eins beendet, dann ein Kaffee." };
const REASON = { zh: "完成了一件拖了很久的事。", en: "Finally finished something I had postponed.", de: "Endlich etwas lange Aufgeschobenes beendet." };
const FAILED = { zh: "照片未能保存，请重试。", en: "The photo could not be saved. Try again.", de: "Das Foto konnte nicht gespeichert werden. Versuche es erneut." };

const STATES = {
  blank: {},
  mood: { value: { mood: "平静", reason: true } },
  habits: { value: { completed: ["h3", "h4"] } },
  nohabits: { habits: 0 },
  manyhabits: { habits: 24, value: { completed: DONE } },
  longnote: { value: { note: 12 } },
  design: { value: { mood: "平静", completed: DONE, note: 1, photos: 1 }, changed: true },
  photo1: { value: { photos: 1 }, saved: 1 },
  full: { saved: 3 },
  photofail: { value: { mood: "很好" }, photoError: true },
  conflict: { value: { note: 1 }, conflict: true, changed: true },
  saving: { value: { mood: "低落", note: 1, photos: 1 }, saving: "slow", changed: true },
  draft: { value: { mood: "平静", note: 1, date: "2026-11-24" }, draftRestored: true, photoLost: true, changed: true },
};

const record = change => (window.__changes ||= []).push(change);
const apply = (photos, change) => {
  if (change.type === "add") return [...photos, { ...PHOTOS[photos.length % 3], id: `new${photos.length}` }];
  if (change.type === "remove") return photos.filter(photo => photo.id !== change.id);
  return photos.map(photo => (photo.id === change.id ? { ...photo, ...(change.type === "fit" ? { fit: change.fit } : { x: change.x, y: change.y }) } : photo));
};

function MoodPreview({ t }) {
  const lang = t.locale.slice(0, 2);
  const copy = moodText[lang];
  const name = new URLSearchParams(location.search).get("state");
  const preset = STATES[name] || {};
  const habits = Array.from({ length: preset.habits ?? 7 }, (_, i) => ({
    id: `h${i + 1}`, name: HABITS[lang][i % 7] + (i < 7 ? "" : ` ${Math.floor(i / 7) + 1}`), icon: ICONS[i % 7],
  }));
  const [first] = useState(() => {
    const given = preset.value || {};
    return {
      date: given.date || TODAY, mood: given.mood || "", reason: given.reason ? REASON[lang] : "", completed: given.completed || [],
      note: given.note ? Array(given.note).fill(NOTE[lang]).join(" ") : "", photos: PHOTOS.slice(0, given.photos || 0),
    };
  });
  const [value, setValue] = useState(first);
  const [open, setOpen] = useState(Boolean(name));
  const [conflict, setConflict] = useState(null);
  const [failed, setFailed] = useState(Boolean(preset.photoError));
  // Stand-in for the three-way switch of TKT-06 (Segmented); replaced when the two are joined.
  const switcher = <div className="preview-switcher" data-placeholder="TKT-06">{["心情与习惯", "记一笔", "专注计时"].map((label, i) => <span key={label}>{lang === "zh" ? label : [["Mood", "Money", "Focus"], ["Stimmung", "Buchen", "Fokus"]][lang === "de" ? 1 : 0][i]}</span>)}</div>;
  return (
    <main className="preview-page">
      <Pill onPress={() => setOpen(true)}>{t.openSheet}</Pill>
      <BottomSheet className="preview-mood-sheet" open={open} onOpenChange={setOpen} title={<span className="preview-sr">{copy.title}</span>} closeLabel={t.close}>
        <MoodEntry lang={lang} value={value} today={TODAY} habits={habits} switcher={switcher}
          progress={{ done: value.completed.length, total: habits.length }}
          onChange={next => { record(next); setValue(next); }}
          onPhoto={change => { record(change); setFailed(false); setValue(current => ({ ...current, photos: apply(current.photos, change) })); }}
          onSubmit={() => (preset.conflict ? setConflict({ note: NOTE[lang].slice(0, 12) }) : record({ type: "submit" }))} onPickDate={() => record({ type: "pickDate" })}
          changed={preset.changed || JSON.stringify(value) !== JSON.stringify(first)} savedPhotos={preset.saved}
          saving={preset.saving} photoError={failed ? FAILED[lang] : ""} onRetryPhoto={() => { record({ type: "retry" }); setFailed(false); }}
          draftRestored={preset.draftRestored} photoLost={preset.photoLost} conflict={conflict}
          onConflictConfirm={() => { record({ type: "overwrite" }); setConflict(null); }} onConflictCancel={() => setConflict(null)} />
      </BottomSheet>
    </main>
  );
}

function PhotosPreview({ t }) {
  const count = Number(new URLSearchParams(location.search).get("count") ?? 3);
  const [photos, setPhotos] = useState(() => PHOTOS.slice(0, count));
  return (
    <main className="preview-page" style={{ paddingTop: "var(--space-6)", marginTop: "var(--ll-safe-top, 0px)" }}>
      <PhotoControl value={photos} labels={moodText[t.locale.slice(0, 2)].photo}
        onChange={change => { record(change); setPhotos(current => apply(current, change)); }} />
    </main>
  );
}

export const moodScreens = [
  { id: "mood", render: props => <MoodPreview {...props} /> },
  { id: "photos", render: props => <PhotosPreview {...props} /> },
];
