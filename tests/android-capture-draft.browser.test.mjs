// The money draft on the device (contract capture-draft): it survives a kill and nothing is taken before it is read.
// What is kept, cleared and left after a failure, and Back, are in android-capture-draft-kept.browser.test.mjs.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before } from "node:test";
import { pathToFileURL } from "node:url";
import { playwrightRoot } from "./playwright-resolve.mjs";
import { androidDist, assertAndroidDistFresh } from "./helpers/android-dist.mjs";
import { nativeBridge, onAndroid } from "./helpers/android-page.mjs";
import { existingUser } from "./helpers/existing-user.mjs";
import { serve } from "./helpers/static-server.mjs";
import { skip, ready, sheet, plus, amount, note, toast, app, holdRead, answer, closePanel, leaveDraft, saveEntry, booked, settled } from "./helpers/capture-draft.mjs";

before(async () => { if (!skip) await assertAndroidDistFresh(); });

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

// The next read of the money draft fails.
const failRead = page => page.evaluate(() => {
  const get = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (...args) {
    const request = get.apply(this, args);
    if (this.name === "drafts" && String(args[0]).endsWith("-money")) { this.transaction.abort(); IDBObjectStore.prototype.get = get; }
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

const unread = page => page.getByText("上次的草稿没读出来");

// The three states in which nothing is taken: only closing works (not while saving), and the two buttons of "unread".
const LOCKED = {
  async reading(page) {
    await leaveDraft(page, "42");
    await page.evaluate(holdRead, "money");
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
    assert.equal(await page.locator(".ll-mood").count(), 0);
  },
  "sending again": async page => { await tapAt(page, "[data-money-save]"); await focusPanel(page); await page.keyboard.press("Enter"); },
};

async function longPress(page) {
  const box = await page.locator(".ll-money-amount-button").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}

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
}

const refuse = page => page.evaluate(() => { window.__fail = true; window.__hold = false; });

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
    if (state === "saving") await t.test("closing waits for the answer", () => backStays(page));
    else await t.test("closing still works", () => closePanel(page));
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
  await page.keyboard.press("m"); // straight to the money form, as "+" goes to the mood section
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

// A write under way holds the panel: Android's Back leaves it there.
const backStays = async page => {
  assert.equal(await page.evaluate(() => window.pressBack()), "handled");
  await page.waitForTimeout(600); // past an exit animation
  assert.equal(await sheet(page).count(), 1);
};

for (const [lang, says] of [["zh", "内容还在"], ["en", "Your input is kept"], ["de", "Eingaben bleiben"]]) {
  test(`an entry without a draft that is not saved stays in the panel and says so (${lang})`, { skip }, () => onAndroid(async page => {
    await sendWithoutDraft(page);
    await backStays(page);
    await refuse(page);
    await page.locator(".ll-money-error").filter({ hasText: says }).waitFor();
    assert.equal(await amount(page), "7");
    await closePanel(page);
    await plus(page);
    assert.equal(await amount(page), "42", "the stored draft, never read until now, is as it was");
  }, { lang, init: nativeBridge }));
}

test("a slow save: it says so, and the panel stays until it is answered", { skip }, app(async page => {
  await LOCKED.saving(page);
  await backStays(page);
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
