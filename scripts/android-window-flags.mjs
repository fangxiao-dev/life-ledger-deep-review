// The appearance flags of the app's window in `dumpsys window windows`, for scripts/android-native-check.mjs.
// The line `apr=` is left out when no flag is set, so null (the window's attributes were not read: no block with
// an `fl=` line) is told apart from an empty list.
export function windowAppearance(dump, app) {
  const block = dump.split(/(?=Window #\d+ )/).find(part => part.split("\n")[0].includes(`${app}/`) && /^\s*fl=/m.test(part));
  if (!block) return null;
  return block.match(/^\s*apr=(.*)$/m)?.[1].trim().split(/\s+/) ?? [];
}
