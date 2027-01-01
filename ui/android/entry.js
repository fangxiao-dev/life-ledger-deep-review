// The Android build's entry: the shared page code, plus the native shell (haptics, safe-area insets).
// A separate entry, so that nothing of it reaches the Web or Mac bundles.
import { startNative } from "./native.js";

export * from "../bootstrap.jsx";

startNative();
