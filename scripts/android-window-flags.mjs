// What scripts/android-native-check.mjs reads out of the device's dumps, one format per Android version
// (tests/android-native.test.mjs keeps a real output of each). Null means "not read", never "none".

// The appearance flags of the app's window in `dumpsys window windows`. From Android 11 the line `apr=` is left out
// when no flag is set, so null (the window's attributes were not read: no block with an `fl=` line) is told apart
// from an empty list. Before Android 11 they are the LIGHT_* bits of the window's systemUiVisibility.
export function windowAppearance(dump, app, sdk = 30) {
  const block = windows(dump).find(part => part.split("\n")[0].includes(`${app}/`) && /^\s*fl=/m.test(part));
  if (!block) return null;
  if (sdk >= 30) return block.match(/^\s*apr=(.*)$/m)?.[1].trim().split(/\s+/) ?? [];
  const bits = block.match(/\bmSystemUiVisibility=0x([0-9a-f]+)/i)?.[1];
  if (bits === undefined) return null;
  return [[0x2000, "LIGHT_STATUS_BARS"], [0x10, "LIGHT_NAVIGATION_BARS"]]
    .filter(([bit]) => parseInt(bits, 16) & bit).map(([, name]) => name);
}

const windows = dump => dump.split(/(?=Window #\d+ )/);

// The visible status and navigation bar in `dumpsys window`, each [left, top, right, bottom] in screen pixels.
export function systemBarFrames(dump) {
  // Before Android 11 there are no inset sources: the bars are SystemUI's own windows.
  if (!dump.includes("InsetsSource ")) {
    const window = name => {
      const block = windows(dump).find(part =>
        new RegExp(`^Window #\\d+ Window\\{\\S+ u\\d+ ${name}\\}`).test(part) && part.includes("mFrame="));
      if (!block || !/\bisVisible=true\b/.test(block)) return null;
      return block.match(/\bmFrame=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/)?.slice(1).map(Number) ?? null;
    };
    return { status: window("StatusBar"), navigation: window("NavigationBar") };
  }
  // Android 11 to 13 call the sources ITYPE_STATUS_BAR, Android 14 and later statusBars.
  const source = type => dump.match(new RegExp(
    `InsetsSource (?:id=\\S+ )?type=${type} frame=\\[(-?\\d+),(-?\\d+)\\]\\[(-?\\d+),(-?\\d+)\\][^\\n]*?visible=true`,
  ))?.slice(1).map(Number) ?? null;
  return {
    status: source("(?:statusBars|ITYPE_STATUS_BAR)"),
    navigation: source("(?:navigationBars|ITYPE_NAVIGATION_BAR)"),
  };
}

// The middle of a SystemUI element in a `uiautomator dump`, [x, y] in screen pixels.
export function systemUiCentre(xml, id) {
  const bounds = xml.match(new RegExp(`resource-id="com\\.android\\.systemui:id/${id}"[^>]*? bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`));
  if (!bounds) return null;
  const [left, top, right, bottom] = bounds.slice(1).map(Number);
  return [Math.round((left + right) / 2), Math.round((top + bottom) / 2)];
}

// Where to tap a quick-settings tile by its name: its round icon, in the upper half of the tile.
export function quickTileIcon(xml, name) {
  const bounds = xml.match(new RegExp(`content-desc="${name}[^"]*"[^>]*? bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`));
  if (!bounds) return null;
  const [left, top, right, bottom] = bounds.slice(1).map(Number);
  return [Math.round((left + right) / 2), Math.round(top + (bottom - top) / 4)];
}

// WCAG contrast of the navigation keys against the bar they sit on, from a raw screenshot (RGBA rows, `width` wide).
// The bar's commonest colour is the background; the keys are the colour furthest from it that covers a key's worth
// of pixels (edges blended by smoothing are too few each to count).
export function barContrast(pixels, width, [left, top, right, bottom]) {
  const counts = new Map();
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const at = (y * width + x) * 4;
      const colour = `${pixels[at]},${pixels[at + 1]},${pixels[at + 2]}`;
      counts.set(colour, (counts.get(colour) || 0) + 1);
    }
  }
  const luminance = colour => colour.split(",").reduce((sum, value, i) => {
    const c = value / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  const [background] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!background) return null;
  const keys = [...counts].filter(([, count]) => count >= 100).map(([colour]) => colour)
    .sort((a, b) => ratio(b, background) - ratio(a, background))[0];
  return { background, key: keys, ratio: ratio(keys, background) };
}

// What to do when a navigation mode cannot be switched to, by `cmd overlay list`: Android 10 (API 29) and later has
// both, so a missing or unread one is a failure; older versions lack gesture navigation.
export function missingNavbar(overlays, overlay, sdk) {
  if (overlays.includes(overlay)) return null;
  return sdk >= 29 ? "fail" : "note";
}
