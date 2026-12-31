// The registry of previewable screens: add one entry per screen. Every entry except the components page
// renders exactly one screen component exported by ui/.
import React from "react";
import { WelcomeIntro, WelcomeStart } from "../../ui/android/Welcome.jsx";
import { ComponentsPage } from "./ComponentsPage.jsx";
import { moodScreens } from "./mood-screens.jsx";

export const screens = [
  { id: "components", render: props => <ComponentsPage {...props} /> },
  // Screens 01 and 02: the buttons do nothing here.
  { id: "welcome-1", render: ({ t }) => <WelcomeIntro lang={t.locale.slice(0, 2)} /> },
  { id: "welcome-2", render: ({ t }) => <WelcomeStart lang={t.locale.slice(0, 2)} /> },
  ...moodScreens,
];
