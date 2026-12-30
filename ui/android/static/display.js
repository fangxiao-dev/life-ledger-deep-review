// Android only, a classic script in <head> so it runs before the first paint. Reads the display settings the
// 2001002 release wrote (contract android-display); a missing or broken value means the defaults. It only ever
// adds motion-reduced: the system setting, handled by index.html, stays in force.
(() => {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem("life-ledger-android-display-v1")); } catch { /* defaults */ }
  if (saved?.fontScale === "large") document.documentElement.dataset.fontScale = "large";
  if (saved?.reducedMotion === true) document.documentElement.classList.add("motion-reduced");
})();
