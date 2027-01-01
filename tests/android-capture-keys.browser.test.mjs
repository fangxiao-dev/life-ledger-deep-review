// A physical keyboard against every change that moves the focus (invariant: a key goes into the amount, or the form
// looks disabled at that moment, or a text field has it). The model test has no input layer, so these are its cases.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { hasPlaywright } from "./playwright-resolve.mjs";
import { assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid, openTab, toMoney } from "./helpers/android-page.mjs";

const skip = !hasPlaywright;
before(async () => { if (!skip) await assertAndroidDistFresh(); });

// In the page: what a key meets (window.__met, taken before the panel sees it), and switches of the drafts and records.
function probe() {
  window.amountShown = () => document.querySelector(".ll-money-number")?.textContent;
  window.looksOff = () => !document.querySelector(".ll-money") || Boolean(document.querySelector(".ll-money-info")?.inert)
    || document.querySelectorAll(".kit-scrim").length > 1;
  window.addEventListener("keydown", () => { window.__met = { off: looksOff(), field: Boolean(document.activeElement?.matches("input, textarea")), before: amountShown() ?? "0" }; }, true);
  const get = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (...args) {
    if (this.name === "drafts" && String(args[0]).endsWith("-money") && window.__failRead) { window.__failRead = false; throw new Error("placeholder failure"); }
    const request = get.apply(this, args), store = this;
    const keep = () => { if (window.__holdRead) store.count().onsuccess = keep; };
    if (this.name === "drafts") keep();
    return request;
  };
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args), store = this;
    const keep = () => {
      if (window.__holdRecord) store.get("none").onsuccess = keep;
      else if (window.__failRecord) { window.__failRecord = false; store.transaction.abort(); }
    };
    if (this.name !== "drafts") keep();
    return request;
  };
}
const app = run => () => onAndroid(run, { init: `(${nativeBridge})(); (${probe})();` });

const sheet = page => page.locator(".ll-money-sheet");
const settled = page => page.waitForTimeout(600);
const plus = async page => { await page.locator(".ll-android-nav .kit-add").click(); await sheet(page).waitFor(); await toMoney(page); await settled(page); };
const close = async page => { await page.evaluate(() => window.pressBack()); await sheet(page).waitFor({ state: "detached" }); };
const ready = "Boolean(document.querySelector('.ll-money')) && !document.querySelector('.ll-money-info').inert";
// A press as a finger makes it: the button takes the focus, and takes it along when it goes.
const pressed = selector => `(() => { const button = document.querySelector(${JSON.stringify(selector)}); button.focus(); button.click(); })()`;
const failedRead = async page => {
  await page.evaluate(() => { window.__failRead = true; });
  await plus(page);
  await page.locator("[data-money-direct]").waitFor();
};

// prepare: up to the change. It is made by a press on `press`, or else by the page script `change`. done: page
// expression, true once it is made.
const CHANGES = {
  // By the Money page's button: "+" opens the mood section.
  "the panel opens": { prepare: page => openTab(page, "ledger"), press: "#ledgerView [data-money-add]", done: ready },
  "the draft is read": {
    prepare: async page => {
      await openTab(page, "ledger");
      await page.evaluate(() => { window.__holdRead = true; });
      await page.locator("#ledgerView [data-money-add]").click();
      await page.locator(".ll-money-status[role=status]").waitFor();
      await settled(page);
    },
    change: "window.__holdRead = false", done: ready,
  },
  "try again": { prepare: failedRead, press: "[data-money-retry]", done: ready },
  "enter without a draft": { prepare: failedRead, press: "[data-money-direct]", done: ready },
  "a save fails": {
    prepare: async page => {
      await plus(page);
      await page.keyboard.type("4");
      await page.evaluate(() => window.LifeLedgerStateStore.flush());
      await page.waitForTimeout(300); // the default categories are stored
      await page.evaluate(() => { window.__holdRecord = window.__failRecord = true; });
      await page.locator("[data-money-save]").click();
      await page.locator(".ll-money-status[role=status]").waitFor();
    },
    change: "window.__holdRecord = false", done: `Boolean(document.querySelector('.ll-money-error')) && ${ready}`,
  },
  "a picker is leaving": {
    prepare: async page => { await plus(page); await page.locator(".ll-money-category").click(); await page.locator(".ll-picker-sheet .kit-row").first().waitFor(); await settled(page); },
    press: ".ll-picker-sheet .kit-row", done: "Boolean(document.querySelector('.ll-money-category'))",
  },
  "a picker is gone": {
    prepare: async page => { await plus(page); await page.locator(".ll-money-category").click(); await page.locator(".ll-picker-sheet .kit-row").first().waitFor(); await settled(page); },
    press: ".ll-picker-sheet .kit-row", done: "document.querySelectorAll('.kit-scrim').length === 1",
  },
  // The panel has no confirm dialog of its own; this stands for one: a layer over it that holds the focus, then goes.
  "a dialog is gone": {
    prepare: async page => {
      await plus(page);
      await page.evaluate(() => {
        const layer = document.body.appendChild(document.createElement("div"));
        layer.className = "kit-scrim test-dialog";
        layer.innerHTML = "<button>ok</button>";
        layer.firstChild.focus();
      });
    },
    change: "document.querySelector('.test-dialog').remove()", done: "!document.querySelector('.test-dialog')",
  },
  "back from another section": {
    prepare: async page => { await plus(page); await page.getByRole("tab", { name: "心情与习惯" }).click(); },
    press: ".ll-money-sheet .ll-segmented-wide [role=tab][data-key=money]", done: ready,
  },
  "the note loses the focus": {
    prepare: async page => { await plus(page); await page.locator("[data-money-note]").click(); },
    // The sheet's focus containment may put the focus back into the note: then the key is the note's.
    change: "document.activeElement.blur()", done: "true",
  },
  "the paste offer goes": {
    prepare: async page => {
      await plus(page);
      const box = await page.locator(".ll-money-amount-button").boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.locator(".ll-money-paste").waitFor();
      await page.mouse.up();
    },
    change: "document.querySelector('.ll-money-paste').blur()", done: "!document.querySelector('.ll-money-paste')",
  },
};

// Makes the change in the page and presses 7 in the same task as it shows, or a frame later.
const pressInPage = (page, change, done, frame) => page.evaluate(([change, done, frame]) => new Promise(resolve => {
  const made = () => Boolean((0, eval)(done));
  const press = () => {
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "7", bubbles: true, cancelable: true }));
    resolve();
  };
  let over = false;
  const look = () => {
    if (over || !made()) return;
    over = true;
    watch.disconnect();
    if (frame) requestAnimationFrame(press); else press();
  };
  const watch = new MutationObserver(look);
  watch.observe(document.body, { subtree: true, childList: true, attributes: true });
  (0, eval)(change);
  queueMicrotask(look); // a change the page does not show as a mutation
  const poll = setInterval(() => { look(); if (over) clearInterval(poll); }, 20);
}), [change, done, frame]);

const WHEN = {
  "in the same task": (page, { press, change, done }) => pressInPage(page, press ? pressed(press) : change, done, false),
  "a frame later": (page, { press, change, done }) => pressInPage(page, press ? pressed(press) : change, done, true),
  // Real input on a slow device, the key right behind the finger: nothing waits for the page in between.
  "on a slow device": async (page, { press, change, done }) => {
    const box = press && await page.locator(press).first().boundingBox();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 8 });
    if (press) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await Promise.all([page.mouse.up(), page.keyboard.press("7")]);
    } else {
      await page.evaluate(change);
      await page.waitForFunction(done, null, { polling: "raf" });
      await page.keyboard.press("7");
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  },
};

for (const [name, change] of Object.entries(CHANGES)) {
  for (const [when, act] of Object.entries(WHEN)) {
    test(`${name}, a key ${when}: it goes into the amount, or the form looks disabled`, { skip, timeout: 60_000 }, app(async page => {
      await change.prepare(page);
      await page.evaluate(() => { window.__met = null; });
      await act(page, change);
      await page.waitForTimeout(400);
      const met = await page.evaluate(() => window.__met);
      assert.ok(met, "the key was pressed");
      const taken = met.before === "0" ? "7" : `${met.before}7`;
      const shown = await page.evaluate(() => amountShown());
      if (met.off || met.field) assert.ok(shown === undefined || shown === met.before, `not the amount's, yet ${shown}`);
      else assert.equal(shown, taken);
    }));
  }
}

test("while a picker or a dialog is over the panel no key reaches the amount, wherever the focus is", { skip }, app(async page => {
  await plus(page);
  await page.keyboard.type("4");
  for (const control of [".ll-money-category", ".ll-money-meta .kit-pill"]) {
    await page.locator(control).first().click();
    await page.locator(".ll-picker-sheet").waitFor();
    await page.keyboard.type("7");
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.type("8");
    await page.keyboard.press("Enter");
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "9");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    assert.equal(await page.locator(".ll-money-number").textContent(), "4");
    await page.evaluate(() => window.pressBack());
    await page.locator(".ll-picker-sheet").waitFor({ state: "detached" });
  }
  assert.equal(await page.evaluate(() => window.LifeLedgerData.read().ledger.transactions.length), 0);
}));

test("with the focus on the page itself, paste and Enter are the panel's too", { skip }, app(async page => {
  await page.keyboard.press("m"); // straight to the money form: after a tap on a section the focus goes back to it
  await sheet(page).waitFor();
  await settled(page);
  await page.evaluate(() => {
    document.activeElement.blur();
    const data = new DataTransfer();
    data.setData("text/plain", "12");
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.equal(await page.locator(".ll-money-number").textContent(), "12");
  await page.keyboard.press("Enter");
  await sheet(page).waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.LifeLedgerData.read().ledger.transactions.length), 1);
}));
