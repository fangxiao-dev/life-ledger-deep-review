// The registry of previewable screens: add one entry per screen. Every entry except the components page
// renders exactly one screen component exported by ui/.
import React from "react";
import { ComponentsPage } from "./ComponentsPage.jsx";

export const screens = [
  { id: "components", render: props => <ComponentsPage {...props} /> },
];
