// Preview only: picks the language and the registered screen (?screen=id). Reads and writes no storage.
import React from "react";
import { I18nProvider } from "react-aria-components";
import { createRoot } from "react-dom/client";
import "../../public/tokens.css";
import { runMotion, setHaptics } from "../../ui/kit/motion.js";
import "./preview.css";
import { screens } from "./screens.jsx";
import { pending, text } from "./text.js";

const query = new URLSearchParams(location.search);
const lang = [query.get("lang"), document.documentElement.dataset.defaultLang].find(value => text[value]) || "zh";
const screen = screens.find(item => item.id === query.get("screen")) || screens[0];
// For the browser test: the registry, and a way to inject a fake haptics bridge.
window.__preview = { screens: screens.map(item => item.id), runMotion, setHaptics };
document.documentElement.lang = text[lang].locale;
const t = text[lang];
// The label and the pending list belong to the preview, not to a screen: every registered screen gets them.
createRoot(document.getElementById("root")).render(
  <I18nProvider locale={t.locale}>
    <strong className="preview-badge">{t.badge}</strong>
    {screen.render({ t })}
    <section className="preview-pending">
      <h2>{t.pending}</h2>
      <ul>{pending.map(line => <li key={line}>{line}</li>)}</ul>
    </section>
  </I18nProvider>,
);
