// Preview only: picks the language and the registered screen (?screen=id). Reads and writes no storage.
import React from "react";
import { I18nProvider } from "react-aria-components";
import { createRoot } from "react-dom/client";
import "../../public/tokens.css";
import "../../core/ledger-core.js"; // amounts, default categories
import { runMotion, setHaptics } from "../../ui/kit/motion.js";
import { backLayers } from "../../ui/back-layers.js";
import "./preview.css";
import { screens } from "./screens.jsx";
import { text } from "./text.js";

const query = new URLSearchParams(location.search);
const lang = [query.get("lang"), document.documentElement.dataset.defaultLang].find(value => text[value]) || "zh";
const screen = screens.find(item => item.id === query.get("screen")) || screens[0];
// For the browser test: the registry, and a way to inject a fake haptics bridge.
window.__preview = { screens: screens.map(item => item.id), runMotion, setHaptics, backLevels: () => backLayers().map(layer => layer.level) };
document.documentElement.lang = text[lang].locale;
const t = text[lang];
// The label belongs to the preview, not to a screen: every registered screen gets it.
createRoot(document.getElementById("root")).render(
  <I18nProvider locale={t.locale}>
    <strong className="preview-badge">{t.badge}</strong>
    {screen.render({ t })}
  </I18nProvider>,
);
