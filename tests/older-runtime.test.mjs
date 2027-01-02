// Older browsers and a page from an older cache next to this core.
import test from "node:test";
import assert from "node:assert/strict";
import { cloneData } from "../core/config.js";
import { phoneTabs } from "../core/navigation.js";

test("without structuredClone a part that is not there stays away", () => {
  const own = globalThis.structuredClone;
  try {
    globalThis.structuredClone = undefined;
    assert.deepEqual([cloneData(undefined), cloneData({ a: [1] })], [undefined, { a: [1] }]);
  } finally { globalThis.structuredClone = own; }
});

test("an older page that passes no default tabs gets the order it has", () => {
  assert.deepEqual(phoneTabs([], ["today", "week", "ledger", "review", "timeline"]), ["today", "week", "ledger", "review"]);
});
