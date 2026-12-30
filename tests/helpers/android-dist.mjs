// The Android tests load android-dist as `npm run android:prepare` left it; they never rebuild it. This helper
// prepares a second copy from the current source in a temp folder and fails if android-dist differs from it, so a
// missing or stale product cannot pass.
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { prepare } from "../../scripts/android-prepare.mjs";

export const androidDist = fileURLToPath(new URL("../../android-dist/", import.meta.url));

async function files(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter(entry => entry.isFile()).map(entry => relative(root, join(entry.parentPath, entry.name))).sort();
}

export async function assertAndroidDistFresh() {
  const temp = await mkdtemp(join(tmpdir(), "ll-android-dist-"));
  try {
    await prepare(temp);
    const hint = "run npm run android:prepare";
    const expected = await files(temp);
    assert.deepEqual(await files(androidDist), expected, `android-dist is missing or stale: ${hint}`);
    for (const name of expected) {
      const [built, current] = await Promise.all([readFile(join(androidDist, name)), readFile(join(temp, name))]);
      assert.ok(built.equals(current), `android-dist/${name.replaceAll("\\", "/")} is stale: ${hint}`);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
