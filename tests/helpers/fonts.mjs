// Before sizes are compared or hit-tested: load every declared face and check that it is in. The bundled Android font
// uses font-display: swap, so a page measured early has the fallback's line heights.
// document.fonts.ready alone resolves at once when nothing has asked for a face yet.
export const fontsLoaded = page => page.evaluate(async () => {
  const faces = [...document.fonts];
  await Promise.all(faces.map(face => face.load()));
  await document.fonts.ready;
  const missing = faces.filter(face => face.status !== "loaded").map(face => face.family);
  if (missing.length) throw new Error(`fonts not loaded: ${missing}`);
});
