// What the draft keeps and loses: writes that fail or hang, clearing, the panel's Back layer and what an opening shows
// again. Reading it and the locked states are in android-capture-draft.browser.test.mjs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { before } from "node:test";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid } from "./helpers/android-page.mjs";
import { putDraft, readDraft } from "./helpers/android-drafts.mjs";
import { skip, ready, sheet, plus, amount, note, toast, app, holdRead, answer, closePanel, leaveDraft, saveEntry, booked, settled } from "./helpers/capture-draft.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

const dateOf = page => page.getByRole("button", { name: /^日期 / }).textContent();

async function pickDay(page, day) {
  await page.getByRole("button", { name: /^日期 / }).click();
  await page.locator(`.ll-picker-sheet [data-date="${day}"]`).click();
  await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
}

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

// Both in one task of the page, so that nothing of the test's own comes between the press and Back.
const plusThenBack = page => page.evaluate(() => {
  document.querySelector(".ll-android-nav .kit-add").click();
  return window.pressBack();
});

const unheard = page => page.waitForFunction(() => window.backListeners() === 0, null, { timeout: 2000 });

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

test("nothing could be stored and the save then failed: the panel stayed for it, and opening again shows what was typed", { skip }, app(async page => {
  await page.evaluate(() => window.LifeLedgerStateStore.flush());
  await plus(page);
  await settled(page);
  await page.evaluate(nothingStored);
  await page.keyboard.type("45");
  await note(page).fill("Notiz 1");
  await toast(page, "草稿没能存下");
  await page.locator("[data-money-save]").click();
  assert.equal(await page.evaluate(() => window.pressBack()), "handled");
  await page.locator(".ll-money-status[role=status]").filter({ hasText: "仍在保存" }).waitFor({ timeout: 400 });
  await page.waitForTimeout(600); // past an exit animation
  assert.equal(await sheet(page).count(), 1);
  await page.evaluate(() => { window.__full = true; });
  await page.locator(".ll-money-error").filter({ hasText: "没有存上" }).waitFor();
  await closePanel(page);
  assert.equal(await readDraft(page), null, "no draft is on disk");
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
  await page.keyboard.press("m"); // the money form makes an id when it opens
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
  await page.keyboard.press("m"); // the money form makes an id when it opens
  await toast(page, "没能打开");
  assert.equal(await sheet(page).count(), 0);
  await plus(page);
}));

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
