// An export of many photos keeps no file it has written already (a big library would not fit in memory otherwise).
// Measured in a process of its own, which can collect garbage on demand.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("a file that is written is let go, on every way an export takes", () => {
  const child = fileURLToPath(new URL("./helpers/export-release.mjs", import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, ["--expose-gc", child], { encoding: "utf8", timeout: 30000 }));
  for (const [way, { most, read, finished }] of Object.entries(result)) {
    assert.deepEqual([read, finished], [12, true], way);
    // The one before may still sit in a register.
    assert.ok(most <= 2, `${way}: ${most} earlier files were still in memory`);
  }
});
