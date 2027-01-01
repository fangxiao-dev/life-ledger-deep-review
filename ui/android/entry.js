// The Android build's entry: the shared page code, plus the native shell (haptics, safe-area insets) and the guard
// against a late second click.
// A separate entry, so that nothing of it reaches the Web or Mac bundles.
import { startNative } from "./native.js";
import { oneClickPerTouch } from "./one-click.js";

export * from "../bootstrap.jsx";

oneClickPerTouch(window);
startNative();
