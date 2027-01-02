// First run, screens 01 and 02. Presentation only: the caller decides what the buttons do.
import React from "react";
import { Button } from "react-aria-components";
import "./welcome.css";
import { welcomeText } from "./welcome-text.js";

const Glyph = ({ width = 2, children }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const CHECK = <Glyph width={2.6}><path d="M5 13l4 4L19 7" /></Glyph>;
const FEATURES = [
  ["amber", <Glyph><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></Glyph>],
  ["sage", <Glyph><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M3 10h18M7 15h4" /></Glyph>],
  ["violet", <Glyph><rect x="3" y="4" width="18" height="12" rx="2.5" /><path d="M8 20h8M12 16v4" /></Glyph>],
];
const PROMISES = [
  ["sage", CHECK],
  ["sky", <Glyph width={2.2}><path d="M17.5 19H7a5 5 0 0 1-.5-9.98A6 6 0 0 1 18.2 10.5 4.2 4.2 0 0 1 17.5 19z" /></Glyph>],
  ["sage", CHECK],
];

const copy = lang => welcomeText[lang] || welcomeText.en;
const Dots = ({ at }) => <div className="welcome-dots" aria-hidden="true">{[0, 1].map(i => <span key={i} data-active={i === at || undefined}></span>)}</div>;
const Notice = ({ text }) => text ? <p className="welcome-notice" role="alert">{text}</p> : null;
const Item = ({ tone, icon, text: [title, sub] }) => (
  <li className="welcome-card">
    <span className={`welcome-icon welcome-icon-${tone}`}>{icon}</span>
    <span><span className="welcome-title">{title}</span><span className="welcome-sub">{sub}</span></span>
  </li>
);

export function WelcomeIntro({ lang, onContinue, onSkip, notice }) {
  const t = copy(lang);
  return (
    <main className="welcome" lang={lang}>
      <div className="welcome-top">
        <span className="welcome-brand">
          {/* The app icon, drawn with theme variables instead of its own colours. */}
          <svg viewBox="0 0 512 512" aria-hidden="true">
            <rect width="512" height="512" rx="116" fill="var(--brand-ink)" />
            <circle cx="392" cy="92" r="112" fill="var(--sage)" opacity="0.3" />
            <path d="M66 424c97-70 225-82 380-30" fill="none" stroke="var(--sage)" strokeWidth="24" strokeLinecap="round" />
            <circle cx="258" cy="96" r="28" fill="var(--on-brand)" />
            <path d="m246 139-35 70 48 24 23 145M246 145l62 46 46-23M212 208l-62 139" fill="none" stroke="var(--on-brand)" strokeWidth="26" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Life Ledger
        </span>
        <Button className="welcome-skip" onPress={onSkip}>{t.skip}</Button>
      </div>
      <div className="welcome-body">
        <div className="welcome-art">
          <span className="welcome-halo" aria-hidden="true"></span>
          <span className="welcome-float welcome-float-start"><span className="welcome-dot"></span>{t.moodPill}</span>
          <svg width="188" height="142" viewBox="0 0 160 120" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M36 96h88M40 96c14-28 66-28 80 0" stroke="var(--brand-ink)" strokeWidth="1.6" />
            <path d="M80 48V28M62 58l-12-8M98 58l12-8M56 42l-8-12M104 42l8-12" stroke="var(--muted)" strokeWidth="1.5" />
            <circle cx="80" cy="52" r="14" fill="var(--good)" fillOpacity="0.14" stroke="var(--sage)" strokeWidth="2.1" />
          </svg>
          <span className="welcome-float welcome-float-end"><span className="welcome-dot"></span>{t.habitPill}</span>
        </div>
        <p className="welcome-kicker">{t.introKicker}</p>
        <h1>{t.introTitle}</h1>
        <p className="welcome-lead" lang="en">Understand your past. Shape your future.</p>
        <ul className="welcome-features">
          {FEATURES.map(([tone, icon], i) => <Item key={i} tone={tone} icon={icon} text={t.features[i]} />)}
        </ul>
      </div>
      <div className="welcome-foot">
        <Notice text={notice} />
        <Dots at={0} />
        <Button className="welcome-button welcome-primary" onPress={onContinue}>{t.next} <span aria-hidden="true">→</span></Button>
      </div>
    </main>
  );
}

// `progress`: what is being done right now; the buttons wait while it is shown.
export function WelcomeStart({ lang, onStart, onImport, onBack, notice, progress }) {
  const t = copy(lang);
  return (
    <main className="welcome welcome-start" lang={lang}>
      <div className="welcome-top">
        <Button className="welcome-back" aria-label={t.back} onPress={onBack} isDisabled={Boolean(progress)}><Glyph width={2.2}><path d="M15 18l-6-6 6-6" /></Glyph></Button>
      </div>
      <div className="welcome-body">
        <div className="welcome-art welcome-art-small">
          <svg width="158" height="112" viewBox="0 0 160 120" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <g stroke="var(--brand-ink)" strokeWidth="1.7"><rect x="34" y="24" width="92" height="64" rx="12" fill="var(--ll-surface-float)" /><path d="M34 42h92" /></g>
            <g stroke="var(--muted)" strokeWidth="1.6"><circle cx="48" cy="33" r="2.2" /><circle cx="58" cy="33" r="2.2" /><path d="M52 78h56" opacity="0.5" /></g>
            <g stroke="var(--sage)" strokeWidth="2.2"><circle cx="80" cy="60" r="14" fill="var(--sage-light)" /><path d="M73.5 60l4.5 4.5 9-10" /></g>
          </svg>
          <span className="welcome-badge">
            <Glyph width={2.2}><rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Glyph>
            {t.badge}
          </span>
        </div>
        <p className="welcome-kicker">{t.startKicker}</p>
        <h1>{t.startTitle}</h1>
        <p className="welcome-lead">{t.startLead}</p>
        <div className="welcome-card welcome-promises">
          <ul>
            {PROMISES.map(([tone, icon], i) => (
              <li key={i}>
                <span className={`welcome-icon welcome-icon-${tone}`}>{icon}</span>
                <span><span className="welcome-title">{t.promises[i][0]}</span><span className="welcome-sub">{t.promises[i][1]}</span></span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="welcome-foot">
        <Notice text={notice} />
        {progress ? <p className="welcome-progress" role="status">{progress}</p> : null}
        <Dots at={1} />
        <Button className="welcome-button welcome-primary" onPress={onStart} isDisabled={Boolean(progress)}>{t.start} <span aria-hidden="true">→</span></Button>
        <Button className="welcome-button welcome-secondary" onPress={onImport} isDisabled={Boolean(progress)}>
          <Glyph><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></Glyph>
          {t.import}
        </Button>
      </div>
    </main>
  );
}
