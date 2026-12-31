// The stored drafts against a small IndexedDB stand-in: clearing them. The stand-in keeps the one promise the module
// relies on, that transactions over one store run in the order they were made (the browser tests check the real one).
import assert from "node:assert/strict";
import fs from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { clearDrafts, draftKey, drafts } from "../ui/android/drafts.js";

const rows = new Map();
let queue = Promise.resolve();
let answering = true;
const database = {
  transaction() {
    const transaction = {};
    const work = [];
    const request = run => {
      const made = {};
      work.push(() => { made.result = run(); });
      return made;
    };
    transaction.objectStore = () => ({
      get: key => request(() => rows.get(key)),
      put: (row, key) => request(() => { rows.set(key, row); }),
      delete: key => request(() => { rows.delete(key); }),
      clear: () => request(() => { rows.clear(); }),
    });
    if (answering) {
      queue = queue.then(() => new Promise(resolve => setImmediate(() => { work.forEach(run => run()); transaction.oncomplete(); resolve(); })));
    }
    return transaction;
  },
};
globalThis.indexedDB = {
  open() {
    const request = {};
    setImmediate(() => { request.result = database; request.onsuccess(); });
    return request;
  },
};
const stored = () => [...rows.keys()];

test("clearing waits for the writes already sent and then takes every row", async () => {
  await drafts.read("money");
  const sent = [drafts.put("money", { n: 1 }), drafts.put("capture", { n: 2 })];
  assert.equal(await clearDrafts(), true);
  assert.deepEqual(await Promise.all(sent), [true, true]);
  assert.deepEqual(stored(), []);
});

test("clearing again, also at once, is harmless", async () => {
  assert.deepEqual(await Promise.all([clearDrafts(), clearDrafts()]), [true, true]);
  assert.equal(await clearDrafts(), true);
  assert.deepEqual(stored(), []);
});

test("after clearing, a new draft is stored", async () => {
  await clearDrafts();
  assert.equal(await drafts.read("money"), undefined);
  assert.equal(await drafts.put("money", { n: 3 }), true);
  assert.deepEqual(await drafts.read("money"), { n: 3 });
});

test("no answer in five seconds is false, not a wait for ever", async t => {
  await drafts.read("money"); // the database is open
  t.mock.timers.enable({ apis: ["setTimeout"] });
  answering = false;
  let answer;
  const cleared = clearDrafts().then(value => { answer = value; });
  const turn = () => new Promise(resolve => setImmediate(resolve));
  await turn();
  t.mock.timers.tick(4999);
  await turn();
  assert.equal(answer, undefined);
  t.mock.timers.tick(1);
  await cleared;
  assert.equal(answer, false);
  answering = true;
});

// What the module takes for granted: a clearing never meets a draft session, whose memory would outlive it. Only the
// welcome page calls it today. When the clearing line's start-up step (#120) calls it too, add that file here.
test("only the welcome page clears the drafts", () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const callers = ["ui", "core"].flatMap(folder => fs.readdirSync(join(root, folder), { recursive: true })
    .filter(name => /\.(m?js|jsx)$/.test(name)).map(name => `${folder}/${name.replaceAll("\\", "/")}`))
    .filter(name => name !== "ui/android/drafts.js" && /\bclearDrafts\b/.test(fs.readFileSync(join(root, name), "utf8")));
  assert.deepEqual(callers, ["ui/android/FirstRun.jsx"]);
});
