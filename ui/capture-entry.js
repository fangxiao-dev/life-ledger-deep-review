// How the old pages open the Android capture panel without importing ui/android, which the Web and Mac builds do
// not contain. Only Android branches call openCapture.
let opener = null;
export function setCaptureOpener(next) { opener = next; }
// options: date, the day a new entry starts on (today when left out); behind, shrink the page behind the panel ("+").
export function openCapture(segment, options) { opener?.(segment, options); }
