// The money draft on the device (contract capture-draft, the fourth plan): it survives a kill, nothing is taken before
// it is read, and it goes when this device is cleared.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before } from "node:test";
import { pathToFileURL } from "node:url";
import { hasPlaywright, playwrightRoot } from "./playwright-resolve.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid } from "./helpers/android-page.mjs";
import { putDraft, readDraft } from "./helpers/android-drafts.mjs";
import { existingUser } from "./helpers/existing-user.mjs";
import { serve } from "./helpers/static-server.mjs";

const skip = !hasPlaywright;
before(async () => { if (!skip) await assertAndroidDistFresh(); });

const ready = page => page.waitForFunction(() => window.LifeLedgerUI && window.LifeLedgerTodayWidgets && document.querySelector(".ll-android-nav .kit-add"));
const sheet = page => page.locator(".ll-money-sheet");
const plus = async page => { await page.locator(".ll-android-nav .kit-add").click(); await sheet(page).waitFor(); };
const amount = page => page.locator(".ll-money-number").textContent();
const note = page => page.locator("[data-money-note]");
const toast = (page, words) => page.getByText(words).first().waitFor();
const app = run => () => onAndroid(run, { init: nativeBridge });

// A browser of its own on a kept profile, so that it can be killed: closing it would let it write everything first.
async function launch(profile) {
  const { chromium } = await import(pathToFileURL(join(playwrightRoot, "index.mjs")));
  const args = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"];
  if (process.platform === "linux") args.unshift("--no-sandbox");
  const child = spawn(chromium.executablePath(), args, { stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" });
  const endpoint = await new Promise((resolve, reject) => {
    let said = "";
    child.stderr.on("data", part => {
      said += part;
      const found = said.match(/DevTools listening on (ws:\/\/\S+)/);
      if (found) resolve(found[1]);
    });
    child.on("exit", () => reject(new Error(`the browser did not start:\n${said}`)));
  });
  const context = (await chromium.connectOverCDP(endpoint)).contexts()[0];
  await context.addInitScript(nativeBridge);
  await context.addInitScript(() => {
    localStorage.setItem("life-ledger-language", "zh");
    localStorage.setItem("life-ledger-language-preference-set", "true");
    localStorage.setItem("life-ledger-today-cards-onboarding-dismissed", "1");
  });
  await existingUser(context);
  return { child, context };
}
// Every process at once, as a force-stop does: nothing gets to flush.
async function kill(child) {
  const gone = new Promise(resolve => child.once("exit", resolve));
  if (process.platform === "win32") spawnSync("taskkill", ["/F", "/T", "/PID", String(child.pid)]);
  else process.kill(-child.pid, "SIGKILL");
  await gone;
  await new Promise(resolve => setTimeout(resolve, 500));
}

test("R10: what was typed survives the app being killed 300 ms later", { skip }, async () => {
  const profile = await mkdtemp(join(tmpdir(), "ll-kill-"));
  const server = await serve(androidDist); // one address for both runs: the same origin
  let run;
  const start = async () => {
    run = await launch(profile);
    const page = await run.context.newPage();
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto(server.url);
    await ready(page);
    await plus(page);
    return page;
  };
  try {
    let page = await start();
    await page.waitForTimeout(1000); // the start-up itself is on disk
    // Many writes in a row: the last one has to win.
    await page.keyboard.type("1234567");
    await note(page).fill("Notiz 1");
    await page.waitForTimeout(300);
    await kill(run.child);
    page = await start();
    assert.deepEqual([await amount(page), await note(page).inputValue()], ["1234567", "Notiz 1"]);
  } finally {
    if (run?.child.exitCode === null) await kill(run.child);
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
});

// Keeps the drafts' read transaction open while window.__holdRead is set.
const holdRead = () => {
  const get = IDBObjectStore.prototype.get;
  window.__holdRead = true;
  IDBObjectStore.prototype.get = function (...args) {
    const request = get.apply(this, args);
    const store = this;
    const keep = () => { if (window.__holdRead) store.count().onsuccess = keep; };
    if (this.name === "drafts") keep();
    return request;
  };
};
const answer = page => page.evaluate(() => { window.__holdRead = false; });
// The next read of a draft fails.
const failRead = page => page.evaluate(() => {
  const get = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (...args) {
    const request = get.apply(this, args);
    if (this.name === "drafts") { this.transaction.abort(); IDBObjectStore.prototype.get = get; }
    return request;
  };
});
// Keeps the write of the records (not of a draft) unfinished while window.__hold is set; window.__fail then aborts it.
const holdRecord = () => {
  const put = IDBObjectStore.prototype.put;
  window.__hold = true;
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args);
    const store = this;
    const keep = () => {
      if (window.__hold) store.get("none").onsuccess = keep;
      else if (window.__fail) store.transaction.abort();
    };
    if (this.name !== "drafts") keep();
    return request;
  };
};

// Android's Back: unlike Escape it needs no focus inside the panel.
async function closePanel(page) {
  await page.evaluate(() => window.pressBack());
  await sheet(page).waitFor({ state: "detached" });
}
async function leaveDraft(page, keys) {
  await plus(page);
  await page.keyboard.type(keys);
  await closePanel(page);
}
async function saveEntry(page) {
  await page.locator("[data-money-save]").click();
  await sheet(page).waitFor({ state: "detached" });
}
const booked = page => page.evaluate(() => window.LifeLedgerData.read().ledger.transactions.map(entry => entry.amountMinor));
const unread = page => page.getByText("上次的草稿没读出来");
const dateOf = page => page.getByRole("button", { name: /^日期 / }).textContent();
async function pickDay(page, day) {
  await page.getByRole("button", { name: /^日期 / }).click();
  await page.locator(`.ll-picker-sheet [data-date="${day}"]`).click();
  await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
}

// The three states in which nothing but closing works (plus the two buttons of "unread").
const LOCKED = {
  async reading(page) {
    await leaveDraft(page, "42");
    await page.evaluate(holdRead);
    await plus(page);
    await page.locator(".ll-money-status[role=status]").filter({ hasText: "正在读取草稿" }).waitFor();
    return "0";
  },
  async unread(page) {
    await leaveDraft(page, "42");
    await failRead(page);
    await plus(page);
    await unread(page).waitFor();
    return "0";
  },
  async saving(page) {
    await plus(page);
    await page.keyboard.type("42");
    await page.evaluate(() => window.LifeLedgerStateStore.flush());
    await page.evaluate(holdRecord);
    await page.locator("[data-money-save]").click();
    await page.locator(".ll-money-status[role=status]").filter({ hasText: "仍在保存" }).waitFor();
    return "42";
  },
};
// Puts the focus on the dialog, where a physical keyboard's input arrives.
const focusPanel = page => page.evaluate(() => document.querySelector(".ll-money-sheet [role=dialog], [role=dialog]:has(.ll-money)").focus());
const paste = (page, text) => page.evaluate(value => {
  const data = new DataTransfer();
  data.setData("text/plain", value);
  document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);
// A sheet still sliding in is not where its parts will be: a tap at them would land beside it and close it.
const settled = page => page.waitForTimeout(600);
const tapAt = async (page, selector) => {
  const box = await page.locator(selector).first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

// One case per way in. Each tries its way and then finds the form as it was: the amount, no picker, no other section.
const WAYS = {
  "the keys on screen": async page => { await tapAt(page, '[data-money-key="7"]'); },
  "a physical keyboard": async page => { await focusPanel(page); await page.keyboard.type("7+"); await page.keyboard.press("Backspace"); },
  "the Enter key": async page => { await focusPanel(page); await page.keyboard.press("Enter"); },
  "a long press to paste": async page => {
    await longPress(page);
    assert.equal(await page.locator(".ll-money-paste").count(), 0);
  },
  "Ctrl+V": async page => { await focusPanel(page); await paste(page, "7"); },
  "the note field": async page => {
    await tapAt(page, "[data-money-note]");
    await page.locator("[data-money-note]").focus();
    await page.keyboard.type("x");
    assert.equal(await note(page).inputValue(), "");
  },
  "the pickers": async page => {
    for (const control of [".ll-money-category", ".ll-money-meta .kit-pill", ".ll-money-chips .kit-pill"]) await tapAt(page, control);
    await page.waitForTimeout(300);
    assert.equal(await page.locator(".ll-picker-sheet").count(), 0);
    assert.equal(await page.locator(".ll-money-chips .kit-pill[data-selected]").count(), 0);
  },
  "another section": async page => {
    const tabs = ".ll-money-sheet .ll-segmented-wide [role=tab]";
    const places = await page.locator(tabs).evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
    for (const at of [places[0], places[2]]) await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await page.waitForTimeout(300);
    assert.equal(await page.locator(".ll-capture-mood").count(), 0);
  },
  "sending again": async page => { await tapAt(page, "[data-money-save]"); await focusPanel(page); await page.keyboard.press("Enter"); },
};

for (const [state, enter] of Object.entries(LOCKED)) {
  test(`while ${state}, no way in changes or sends anything`, { skip }, async t => onAndroid(async page => {
    const shown = await enter(page);
    await settled(page);
    const before = await booked(page);
    for (const [name, attempt] of Object.entries(WAYS)) {
      await t.test(name, async () => {
        await attempt(page);
        assert.equal(await amount(page), shown);
        assert.equal(await sheet(page).count(), 1);
        assert.deepEqual(await booked(page), before);
      });
    }
    await t.test("closing still works", () => closePanel(page));
    // Nothing that was tried went in: once it answers, the form is what it was.
    if (state === "reading") {
      await answer(page);
      await plus(page);
      assert.deepEqual([await amount(page), await note(page).inputValue()], ["42", ""]);
    } else if (state === "saving") {
      await page.evaluate(() => { window.__hold = false; });
      await toast(page, "已记一笔");
      assert.deepEqual(await booked(page), [-4200]);
    }
  }, { init: nativeBridge }));
}

async function longPress(page) {
  const box = await page.locator(".ll-money-amount-button").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}

test("the same ways do work once the draft is read", { skip }, app(async page => {
  await plus(page);
  await settled(page);
  await focusPanel(page);
  await page.keyboard.type("4");
  await paste(page, "7");
  assert.equal(await amount(page), "7");
  await longPress(page);
  await page.locator(".ll-money-paste").waitFor();
}));

test("the panel shows once the draft is read, never an empty form first", { skip }, app(async page => {
  await leaveDraft(page, "42");
  await page.evaluate(holdRead);
  await page.locator(".ll-android-nav .kit-add").click();
  await page.waitForTimeout(150);
  assert.equal(await sheet(page).count(), 0, "still reading");
  await answer(page);
  await sheet(page).waitFor();
  assert.equal(await amount(page), "42");
  assert.equal(await page.locator(".ll-money-status").count(), 0);
}));

test("a slow read: the panel says so in disabled style, then fills", { skip }, app(async page => {
  await LOCKED.reading(page);
  assert.equal(await page.locator(".ll-keypad button:not([disabled])").count(), 0);
  assert.equal(await page.locator(".ll-money-info").evaluate(node => getComputedStyle(node).opacity), "0.5");
  await answer(page);
  await page.waitForFunction(() => document.querySelector(".ll-money-number").textContent === "42");
  assert.equal(await page.locator(".ll-keypad button:not([disabled])").count(), 16);
  assert.equal(await page.locator(".ll-money-status").count(), 0);
}));

test("the panel can be closed while the draft is read, and stays closed", { skip }, app(async page => {
  await LOCKED.reading(page);
  await closePanel(page);
  await answer(page);
  await page.waitForTimeout(500);
  assert.equal(await sheet(page).count(), 0);
  await plus(page);
  assert.equal(await amount(page), "42");
}));

test("a read that fails: try again brings the draft", { skip }, app(async page => {
  await LOCKED.unread(page);
  await page.locator("[data-money-retry]").click();
  await page.waitForFunction(() => document.querySelector(".ll-money-number").textContent === "42");
  assert.equal(await unread(page).count(), 0);
}));

test("entering without a draft books the entry and leaves the old one alone; closing drops the new input", { skip }, app(async page => {
  await LOCKED.unread(page);
  await page.locator("[data-money-direct]").click();
  await page.getByText("关掉就不保留").waitFor();
  await page.keyboard.type("7");
  await closePanel(page);
  await plus(page);
  assert.equal(await amount(page), "42");
  await closePanel(page);
  await failRead(page);
  await plus(page);
  await page.locator("[data-money-direct]").click();
  await page.keyboard.type("8");
  await saveEntry(page);
  assert.deepEqual(await booked(page), [-800]);
  await plus(page);
  assert.equal(await amount(page), "42");
}));

test("no answer in five seconds is given up, and a late answer is ignored after choosing to go on", { skip }, app(async page => {
  await LOCKED.reading(page);
  await unread(page).waitFor({ timeout: 10_000 });
  await page.locator("[data-money-direct]").click();
  await page.keyboard.type("7");
  await answer(page);
  await page.waitForTimeout(300);
  assert.equal(await amount(page), "7");
}));

// Up to a direct entry of 7 whose write is under way, over a stored draft of 42 that could not be read.
async function sendWithoutDraft(page) {
  await leaveDraft(page, "42");
  await failRead(page);
  await plus(page);
  await page.locator("[data-money-direct]").click();
  await page.keyboard.type("7");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(holdRecord);
  await page.locator("[data-money-save]").click();
  await closePanel(page);
}
const refuse = page => page.evaluate(() => { window.__fail = true; window.__hold = false; });

for (const [lang, says] of [["zh", "没有存上，这笔没有保留"], ["en", "this entry was not kept"], ["de", "nicht behalten. Bitte neu erfassen"]]) {
  test(`an entry without a draft, closed and then not saved, is said to be gone (${lang})`, { skip }, () => onAndroid(async page => {
    await sendWithoutDraft(page);
    await refuse(page);
    await toast(page, says);
    await plus(page);
    assert.equal(await amount(page), "42", "the stored draft, never read until now, is as it was");
  }, { lang, init: nativeBridge }));
}

test("an entry without a draft that fails after the panel is opened again is still there", { skip }, app(async page => {
  await sendWithoutDraft(page);
  await plus(page);
  await refuse(page);
  await page.locator(".ll-money-error").filter({ hasText: "内容还在" }).waitFor();
  assert.equal(await amount(page), "7");
}));

test("a slow save: it says so, closing is all there is, and opening again returns to it", { skip }, app(async page => {
  await LOCKED.saving(page);
  await closePanel(page);
  await plus(page);
  await page.locator(".ll-money-status[role=status]").filter({ hasText: "仍在保存" }).waitFor();
  assert.equal(await amount(page), "42");
  await page.evaluate(() => { window.__hold = false; });
  await sheet(page).waitFor({ state: "detached" });
  await toast(page, "已记一笔");
  await plus(page);
  assert.equal(await amount(page), "0");
}));

// A restore in the app replaces the record without a reload. What the form made for the record before must not come
// back with it: only the ids of default categories the new one still lacks are used again.
test("after a restore the panel keeps the restored categories and books onto them", { skip }, app(async page => {
  // A record as a backup has it: all default categories but two, which are supplemented when it is used.
  const lacking = await page.evaluate(() => {
    const L = window.LifeLedgerLedger, full = L.normalize(null, { lang: "zh" }), gone = ["pets", "travel"];
    return { ...full, categories: full.categories.filter(item => !gone.includes(item.defaultSlug)),
      meta: { ...full.meta, supplementedSlugs: (full.meta.supplementedSlugs || []).filter(slug => !gone.includes(slug)) } };
  });
  const put = ledger => page.evaluate(async value => {
    window.LifeLedgerData.update(data => { data.ledger = value; });
    await window.LifeLedgerStateStore.flush();
  }, ledger);
  const stored = () => page.evaluate(() => window.LifeLedgerData.read().ledger);
  const bookOne = async () => {
    await plus(page);
    await settled(page);
    await page.keyboard.type("5");
    await saveEntry(page);
  };
  await put(lacking);
  await bookOne();
  const first = await stored();
  const restored = { ...lacking, categories: lacking.categories.map(item => item.defaultSlug === "dining" ? { ...item, name: "Name 1", nameZh: "名称 1" }
    : item.defaultSlug === "health" ? { ...item, archived: true } : item) };
  await put(restored);
  await bookOne();
  const second = await stored();
  for (const category of restored.categories) assert.deepEqual(second.categories.find(item => item.id === category.id), category);
  const made = ledger => ["pets", "travel"].map(slug => ledger.categories.find(item => item.defaultSlug === slug)?.id);
  assert.deepEqual(made(second), made(first));
  assert.equal(second.transactions.length, 1, "the restored record had none before this entry");
}));

// A full disk: no draft is stored, and the record's write is held while window.__full is "hold", then fails.
const nothingStored = () => {
  const put = IDBObjectStore.prototype.put;
  window.__full = "hold";
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args), store = this;
    const keep = () => {
      if (window.__full === "hold") store.get("none").onsuccess = keep;
      else if (window.__full) store.transaction.abort();
    };
    if (this.name === "drafts") this.transaction.abort();
    else keep();
    return request;
  };
};

test("nothing could be stored and the panel was closed during the save: opening shows what was typed", { skip }, app(async page => {
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await plus(page);
  await settled(page);
  await page.evaluate(nothingStored);
  await page.keyboard.type("45");
  await note(page).fill("Notiz 1");
  await toast(page, "草稿没能存下");
  await page.locator("[data-money-save]").click();
  await closePanel(page);
  await page.evaluate(() => { window.__full = true; });
  await toast(page, "没有存上");
  await plus(page);
  assert.deepEqual([await amount(page), await note(page).inputValue()], ["45", "Notiz 1"]);
}));

test("Back before a slow panel shows cancels the opening", { skip }, app(async page => {
  await leaveDraft(page, "42");
  await page.evaluate(holdRead);
  await page.locator(".ll-android-nav .kit-add").click();
  assert.equal(await page.evaluate(() => window.pressBack()), "handled");
  await answer(page);
  await page.waitForTimeout(800);
  assert.equal(await sheet(page).count(), 0);
  assert.equal(await page.evaluate(() => document.body.dataset.activeView), "today");
  await plus(page);
  assert.equal(await amount(page), "42");
}));

// Both in one task of the page, so that nothing of the test's own comes between the press and Back.
const plusThenBack = page => page.evaluate(() => {
  document.querySelector(".ll-android-nav .kit-add").click();
  return window.pressBack();
});
const unheard = page => page.waitForFunction(() => window.backListeners() === 0, null, { timeout: 2000 });

test("Back in the very task of the press on + cancels the opening", { skip }, app(async page => {
  await leaveDraft(page, "42");
  await unheard(page);
  assert.equal(await plusThenBack(page), "handled");
  await page.waitForTimeout(800);
  assert.equal(await sheet(page).count(), 0);
  await unheard(page);
  assert.equal(await page.evaluate(() => window.pressBack()), "exit", "no layer is left");
}));

test("Back right behind a finger tapping + is the panel's", { skip }, app(async page => {
  await unheard(page);
  // Right after the app's own handlers, in the event the press is taken from: on React's root, which stops the event
  // there, so nothing further out hears it.
  await page.evaluate(() => {
    let root = document.querySelector(".ll-android-nav .kit-add");
    while (!Object.keys(root).some(key => key.startsWith("__reactContainer"))) root = root.parentElement;
    for (const type of ["pointerup", "click"]) root.addEventListener(type, () => {
      if (!window.__back && window.backListeners()) window.__back = window.pressBack();
    });
  });
  const box = await page.locator(".ll-android-nav .kit-add").boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.__back), "handled", "listened for by the time the touch is over");
  assert.equal(await sheet(page).count(), 0);
}));

// One registration from the press to the sheet on screen, which adds its own layer on top: nothing is taken down and
// put up again, and one press closes it.
// Wraps the bridge before the app takes hold of it.
const countListening = () => {
  const core = window.__TAURI__.core, invoke = core.invoke;
  window.__listening = [];
  core.invoke = (command, args) => {
    if (command.endsWith("_listener")) window.__listening.push(command.split("|")[1]);
    return invoke(command, args);
  };
};
for (const slow of [false, true]) {
  test(`the listener stays one while the ${slow ? "slow " : ""}panel comes up, and one Back closes it`, { skip }, () => onAndroid(async page => {
    await leaveDraft(page, "42");
    await unheard(page);
    await page.evaluate(() => { window.__listening.length = 0; });
    if (slow) await page.evaluate(holdRead);
    await page.locator(".ll-android-nav .kit-add").click();
    await sheet(page).waitFor();
    await settled(page);
    assert.deepEqual(await page.evaluate(() => [window.__listening, window.backListeners()]), [["register_listener"], 1]);
    assert.equal(await page.evaluate(() => window.pressBack()), "handled");
    await sheet(page).waitFor({ state: "detached" });
    await unheard(page);
  }, { init: `(${nativeBridge})(); (${countListening})();` }));
}

test("no Back layer is left after a saved entry, nor after an opening that threw", { skip }, app(async page => {
  await page.evaluate(() => {
    const real = window.LifeLedgerLedger.createId;
    window.LifeLedgerLedger.createId = () => { window.LifeLedgerLedger.createId = real; throw new Error("placeholder failure"); };
  });
  await page.locator(".ll-android-nav .kit-add").click();
  await toast(page, "没能打开");
  await unheard(page);
  await plus(page);
  await page.keyboard.type("5");
  await saveEntry(page);
  await unheard(page);
  assert.equal(await page.evaluate(() => window.pressBack()), "exit");
}));

test("a draft clear that fails as the welcome page starts is tried again before the first record", { skip }, app(async page => {
  await leaveDraft(page, "8");
  await page.addInitScript(() => {
    const clear = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.clear = function (...args) {
      const request = clear.apply(this, args);
      if (this.name === "drafts" && !sessionStorage.getItem("clear-failed")) {
        sessionStorage.setItem("clear-failed", "1");
        this.transaction.abort();
      }
      return request;
    };
  });
  page.on("dialog", dialog => dialog.accept());
  await page.click(".ll-android-gear");
  await Promise.all([page.waitForEvent("load"), page.click("#settingsClearLocal")]);
  await page.locator("main.welcome").waitFor();
  await page.waitForTimeout(300);
  assert.ok(await readDraft(page), "the first try failed");
  await page.locator(".welcome-primary").click();
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: /开始使用/ }).click()]);
  await ready(page);
  assert.equal(await readDraft(page), null);
}));

// Aborts every write of the records (not of a draft) while window.__full is set.
const fullDisk = () => {
  const put = IDBObjectStore.prototype.put;
  window.__full = true;
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args);
    if (this.name !== "drafts" && window.__full) this.transaction.abort();
    return request;
  };
};

test("default categories that could not be stored: the retry in the same panel saves with the one picked", { skip }, app(async page => {
  await page.evaluate(() => window.LifeLedgerData.update(data => { delete data.ledger; }));
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(fullDisk);
  await plus(page);
  await settled(page);
  assert.equal(await page.evaluate(() => window.LifeLedgerData.read().ledger?.categories?.length || 0), 0, "nothing was stored");
  const chip = page.locator(".ll-money-chips .kit-pill").first();
  const picked = await chip.textContent();
  await chip.click();
  await page.keyboard.type("5");
  await page.locator("[data-money-save]").click();
  await page.locator(".ll-money-error").waitFor();
  await page.evaluate(() => { window.__full = false; });
  await saveEntry(page);
  assert.equal(await page.evaluate(() => {
    const ledger = window.LifeLedgerData.read().ledger;
    return window.LifeLedgerLedger.localizedCategoryName(ledger.categories.find(item => item.id === ledger.transactions[0].categoryId), "zh");
  }), picked);
}));

test("an opening that throws says so and the next one works", { skip }, app(async page => {
  await page.evaluate(() => {
    const real = window.LifeLedgerLedger.createId;
    window.LifeLedgerLedger.createId = () => { window.LifeLedgerLedger.createId = real; throw new Error("placeholder failure"); };
  });
  await page.locator(".ll-android-nav .kit-add").click();
  await toast(page, "没能打开");
  assert.equal(await sheet(page).count(), 0);
  await plus(page);
}));

// Seen, not only present: drawn on top, inside the window, over neither a key nor the amount. The hit test passes over
// what is inert (all but the open sheet) or takes no pointer, so both are lifted while asking.
const noticeSeen = async (page, words) => {
  const notice = page.locator(".toast.show").filter({ hasText: words });
  await notice.waitFor();
  await page.waitForTimeout(300); // it fades in
  return notice.evaluate(node => {
    const inert = [...document.querySelectorAll("[inert]")], pointer = node.style.pointerEvents;
    for (const item of inert) item.inert = false;
    node.style.pointerEvents = "auto";
    const box = node.getBoundingClientRect(), y = box.top + box.height / 2;
    const onTop = [box.left + 16, box.left + box.width / 2, box.right - 16].every(x => node.contains(document.elementFromPoint(x, y)));
    for (const item of inert) item.inert = true;
    node.style.pointerEvents = pointer;
    const under = [...document.querySelectorAll(".ll-money-sheet [data-money-key], .ll-money-sheet [data-money-save], .ll-money-amount-button")]
      .filter(control => {
        const other = control.getBoundingClientRect();
        return other.left < box.right && other.right > box.left && other.top < box.bottom && other.bottom > box.top;
      }).length;
    return { onTop, under, inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, opacity: getComputedStyle(node).opacity };
  });
};

for (const [width, height] of [[412, 915], [915, 412]]) {
  test(`a draft that cannot be written says so where it is seen, over the panel (${width}x${height})`, { skip }, () => onAndroid(async page => {
    await plus(page);
    await settled(page);
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const request = put.apply(this, args);
        if (this.name === "drafts") this.transaction.abort();
        return request;
      };
    });
    await page.keyboard.type("5");
    assert.deepEqual(await noticeSeen(page, "草稿没能存下"), { onTop: true, under: 0, inside: true, opacity: "1" });
    // One with a button (an undo) takes nothing from the panel either: the keys under it still type.
    await page.evaluate(() => window.LifeLedgerPage.showToast("占位", { actionLabel: "撤销", onAction() {}, duration: 10_000 }));
    assert.deepEqual(await noticeSeen(page, "占位"), { onTop: true, under: 0, inside: true, opacity: "1" });
    for (const key of ["7", "8"]) {
      const box = await page.locator(`.ll-money-sheet [data-money-key="${key}"]`).boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    assert.equal(await amount(page), "578");
  }, { width, height, init: nativeBridge }));
}

test("a draft write that is not answered for says so", { skip }, app(async page => {
  await plus(page);
  await page.evaluate(stall);
  await page.keyboard.type("5");
  await toast(page, "草稿没能存下");
  await page.evaluate(() => { window.__stall = false; });
}));

// Holds every later draft transaction behind one that does not finish.
const stall = () => new Promise(resolve => {
  const open = indexedDB.open("life-ledger-drafts", 1);
  open.onsuccess = () => {
    const db = open.result;
    const store = db.transaction("drafts", "readwrite").objectStore("drafts");
    window.__stall = true;
    const keep = () => { if (window.__stall) store.count().onsuccess = keep; else db.close(); };
    keep();
    resolve();
  };
});

test("a draft store that hangs does not hold up a saved entry", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("9");
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await page.evaluate(stall);
  await saveEntry(page);
  assert.deepEqual(await booked(page), [-900]);
  await page.evaluate(() => { window.__stall = false; });
  await page.waitForTimeout(500);
  assert.equal(await readDraft(page), null);
}));

test("a booked draft that was not removed opens empty and is not booked twice", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("5");
  await saveEntry(page);
  const recordId = await page.evaluate(() => window.LifeLedgerData.read().ledger.transactions[0].id);
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await putDraft(page, "money", { recordId, date: "2026-01-02", values: { expression: "5" } });
  await page.reload();
  await ready(page);
  await plus(page);
  assert.equal(await amount(page), "0");
  assert.equal(await readDraft(page), null);
  await page.keyboard.type("6");
  await saveEntry(page);
  assert.deepEqual(await booked(page), [-500, -600]);
}));

test("choices alone are no draft; an amount is, with what was chosen", { skip }, app(async page => {
  await plus(page);
  await page.getByRole("tab", { name: "收入" }).click();
  await closePanel(page);
  assert.equal(await readDraft(page), null);
  await plus(page);
  assert.equal(await page.locator(".ll-money").getAttribute("data-kind"), "expense");
  await page.getByRole("tab", { name: "收入" }).click();
  await page.keyboard.type("5");
  await closePanel(page);
  await plus(page);
  assert.deepEqual([await page.locator(".ll-money").getAttribute("data-kind"), await amount(page)], ["income", "5"]);
}));

test("an untouched panel shows today; a date picked by hand stays until today is chosen again", { skip }, app(async page => {
  await page.clock.setFixedTime(new Date("2027-03-25T12:00:00"));
  await plus(page);
  await closePanel(page);
  await page.clock.setFixedTime(new Date("2027-03-26T12:00:00"));
  await plus(page);
  assert.equal(await dateOf(page), "3月26日 ▾");
  await pickDay(page, "2027-03-20");
  await closePanel(page);
  await plus(page);
  assert.equal(await dateOf(page), "3月20日 ▾");
  await page.getByRole("button", { name: "改为今天" }).click();
  assert.equal(await dateOf(page), "3月26日 ▾");
  await closePanel(page);
  assert.equal(await readDraft(page), null);
}));

test("a save that throws leaves the panel usable", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("5");
  await page.evaluate(() => {
    window.__add = window.LifeLedgerLedger.addTransaction;
    window.LifeLedgerLedger.addTransaction = () => { throw new Error("placeholder failure"); };
  });
  await page.locator("[data-money-save]").click();
  await page.locator(".ll-money-error").waitFor();
  assert.equal(await page.locator("[data-money-save]").isDisabled(), false);
  await page.evaluate(() => { window.LifeLedgerLedger.addTransaction = window.__add; });
  await saveEntry(page);
  assert.deepEqual(await booked(page), [-500]);
}));

test("a closed panel does not read the ledger again on every change", { skip }, app(async page => {
  await page.evaluate(() => window.LifeLedgerData.update(data => { data.ledger = window.LifeLedgerLedger.normalize(data.ledger, { lang: "zh" }); }));
  const reads = () => page.evaluate(() => {
    const real = window.LifeLedgerLedger.normalize;
    let count = 0;
    window.LifeLedgerLedger.normalize = (...args) => { count += 1; return real(...args); };
    window.LifeLedgerData.update(data => { data.meta = { ...data.meta }; });
    window.LifeLedgerLedger.normalize = real;
    return count;
  });
  const untouched = await reads();
  await plus(page);
  await closePanel(page);
  assert.equal(await reads(), untouched);
}));

test("clearing this device in Settings takes the drafts with it", { skip }, app(async page => {
  await leaveDraft(page, "8");
  await putDraft(page, "capture", { values: "other draft" });
  assert.ok(await readDraft(page));
  page.on("dialog", dialog => dialog.accept());
  await page.click(".ll-android-gear");
  await Promise.all([page.waitForEvent("load"), page.click("#settingsClearLocal")]);
  await page.locator("main.welcome").waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual([await readDraft(page), await readDraft(page, "capture")], [null, null]);
}));

// What the model test takes the storage to do (tests/android-draft-model.test.mjs), with the real module and database:
// writes and reads answer in the order they were made, a failed write leaves the old row, and clearing takes what was
// already sent. That a finished write outlives a kill is the first test of this file.
test("the draft storage keeps the order of calls, the old row when a write fails, and clears what was sent", { skip }, app(async page => {
  const source = await readFile(new URL("../ui/android/drafts.js", import.meta.url), "utf8");
  await page.route("**/__drafts.js", route => route.fulfill({ contentType: "text/javascript", body: source }));
  const seen = await page.evaluate(async () => {
    const { drafts, clearDrafts } = await import("/__drafts.js");
    await drafts.read("money");
    const calls = [drafts.put("money", { n: 1 }), drafts.put("money", { n: 2 }), drafts.remove("money"), drafts.put("money", { n: 3 })];
    const ordered = await drafts.read("money");
    await Promise.all(calls);
    const failed = await drafts.put("money", { broken: () => {} });
    const kept = await drafts.read("money");
    const sent = drafts.put("money", { n: 4 });
    const cleared = clearDrafts();
    const after = await drafts.read("money");
    await drafts.put("money", { n: 5 });
    return { ordered, failed, kept, sent: await sent, cleared: await cleared, after: after ?? null, anew: await drafts.read("money") };
  });
  assert.deepEqual(seen, { ordered: { n: 3 }, failed: false, kept: { n: 3 }, sent: true, cleared: true, after: null, anew: { n: 5 } });
}));
