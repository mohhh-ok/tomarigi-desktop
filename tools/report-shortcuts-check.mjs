// Checks the report window's keyboard shortcuts (docs/design/reports.md "Keyboard shortcuts (R20)", Checking it) in the
// mock, in Chromium and WebKit: searching (the bar, the marks, the count, moving, closing, nothing moving under it),
// Esc's order with the dialog, the enlarged view, the box and the bar open at once, ⌘W, the dialog's Tab and Enter, the
// text size keys, ⌘A, and the scroll keys. ⌘ is Meta: the mock runs on a Mac, where the page's table is the Mac's (with
// no app menu, the mock takes ⌘W itself). Prints a table of expected and found. Headless, from a dev-flavoured
// `vite build` (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-shortcuts-check.mjs
// Env: ENGINES (default chromium,webkit), SHOTS (a folder for shots: the bar with matches and with none, the sizes a
// text size gives, Esc's order step by step, the dialog). Exits 1 when any check fails
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, mockPath, mockSite, routeMock, selectText } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-shortcuts", { dev: true });
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const rows = [];
let failed = 0;
const check = (engine, what, want, found) => {
  const ok = String(want) === String(found);
  if (!ok) failed++;
  rows.push(`| ${engine} | ${what} | ${want} | ${found} | ${ok ? "OK" : "NG"} |`);
};

async function step(engine, name, scene) {
  try {
    await scene();
  } catch (e) {
    failed++;
    rows.push(`| ${engine} | ${name} (scene stopped) | — | ${String(e.message).split("\n")[0]} | NG |`);
  }
}

async function open(browser, { mock = "sample", viewport = { width: 960, height: 720 }, scale = 1, locale = "ja-JP" } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, locale });
  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => logs.push(m.text()));
  await routeMock(page, ORIGIN, DIST);
  await page.goto(`${ORIGIN}${mockPath(`view=report&mockReport=${mock}`)}`);
  await page.waitForSelector(".report-markdown");
  await page.waitForTimeout(300);
  return { ctx, page, logs };
}

const shot = async (page, engine, name) => {
  if (!SHOTS) return;
  await page.screenshot({ path: join(SHOTS, `shortcuts-${engine}-${name}.png`) });
};

/** The number of ranges in a highlight, 0 when there is none */
const marked = (page, name) => page.evaluate((n) => CSS.highlights?.get(n)?.size ?? 0, name);
const count = (page) => page.locator(".report-search-count").innerText().catch(() => "");
const barOpen = (page) => page.locator(".report-search").count();
const focusedClass = (page) => page.evaluate(() => document.activeElement?.className ?? "");
/** Where the report's first heading is on the screen: what is being read stays put when the bar opens and closes */
const headingTop = (page) => page.evaluate(() => Math.round(document.querySelector(".report-markdown h2")?.getBoundingClientRect().top ?? -1));
const scrolled = (page) => page.evaluate(() => Math.round((document.querySelector(".report-body")?.scrollTop ?? 0) + (document.querySelector(".report-columns")?.scrollTop ?? 0)));

/** Where each match is on the screen, with the tag of the block it is in */
const matchRects = (page) =>
  page.evaluate(() =>
    ["report-search", "report-search-current"].flatMap((n) =>
      [...(CSS.highlights?.get(n) ?? [])].map((r) => {
        const b = r.getBoundingClientRect();
        const block = r.startContainer.parentElement?.closest("p, li, td, th, pre");
        return { x: Math.floor(b.left), y: Math.floor(b.top), width: Math.ceil(b.width) + 1, height: Math.ceil(b.height) + 1, in: block?.tagName.toLowerCase() ?? "?" };
      }),
    ),
  );

/**
 * The places of `rects` whose pixels change when the whole window is drawn again (the viewport resized and back): a mark
 * the engine left drawn after its highlight went. "" when none
 */
async function stillDrawn(page, rects) {
  const seen = (r) => page.screenshot({ clip: { x: r.x, y: r.y, width: r.width, height: r.height } });
  const before = [];
  for (const r of rects) before.push(await seen(r));
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width + 1, height: size.height });
  await page.waitForTimeout(100);
  await page.setViewportSize(size);
  await page.waitForTimeout(200);
  const left = [];
  for (const [i, r] of rects.entries()) if (!before[i].equals(await seen(r))) left.push(r.in);
  return left.join(",");
}

async function searching(browser, engine) {
  const { ctx, page } = await open(browser);
  await step(engine, "search", async () => {
    const before = await headingTop(page);
    await page.keyboard.press("Meta+f");
    await page.waitForTimeout(100);
    check(engine, "⌘F opens the bar", 1, await barOpen(page));
    check(engine, "the caret is in its field", true, (await focusedClass(page)).includes("report-search-field"));
    check(engine, "opening moves nothing under it", before, await headingTop(page));
    await page.keyboard.type("WARM");
    await page.waitForTimeout(150);
    const all = (await marked(page, "report-search")) + (await marked(page, "report-search-current"));
    check(engine, "every 'warm' is marked, case folded", 5, all);
    check(engine, "one is the current one", 1, await marked(page, "report-search-current"));
    check(engine, "the count", "1 / 5", await count(page));
    await shot(page, engine, "search-found");
    await page.keyboard.press("Enter");
    check(engine, "Enter goes to the next", "2 / 5", await count(page));
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("Shift+Enter");
    check(engine, "Shift+Enter goes back and wraps round", "5 / 5", await count(page));
    await page.keyboard.press("Meta+g");
    check(engine, "⌘G goes on and wraps round", "1 / 5", await count(page));
    await page.keyboard.press("Meta+Shift+g");
    check(engine, "⇧⌘G goes back", "5 / 5", await count(page));
    // ⌘F again: the caret back in the field with its text selected, from wherever the focus is
    await page.locator(".report-note-field, textarea").last().focus();
    await page.keyboard.press("Meta+f");
    await page.waitForTimeout(100);
    const sel = await page.evaluate(() => {
      const f = document.activeElement;
      return f instanceof HTMLInputElement ? f.value.slice(f.selectionStart ?? 0, f.selectionEnd ?? 0) : "";
    });
    check(engine, "⌘F again selects the field's text", "WARM", sel);
    await page.keyboard.type("nothing here");
    await page.waitForTimeout(150);
    check(engine, "no match: 0 件", "0 件", await count(page));
    check(engine, "no match: no marks", 0, (await marked(page, "report-search")) + (await marked(page, "report-search-current")));
    await shot(page, engine, "search-none");
    await page.keyboard.press("Meta+a");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(100);
    check(engine, "an empty field says nothing", "", await count(page));
    await page.keyboard.type("ｗａｒｍ");
    await page.waitForTimeout(150);
    check(engine, "full-width letters count as half-width", "1 / 5", await count(page));
    const scroll = await scrolled(page);
    const where = await matchRects(page);
    check(engine, "the matches looked at on the screen are in", "li,p,pre,td", [...new Set(where.map((r) => r.in))].sort().join(","));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    check(engine, "Esc closes the bar", 0, await barOpen(page));
    check(engine, "the marks go", 0, (await marked(page, "report-search")) + (await marked(page, "report-search-current")));
    check(engine, "the marks go from the screen too (in the paragraph, the list, the table, the code)", "", await stillDrawn(page, where));
    check(engine, "nothing scrolls on closing", scroll, await scrolled(page));
    await page.keyboard.press("Escape");
    check(engine, "Esc with nothing open does nothing", 0, await barOpen(page));
  });
  await ctx.close();
}

async function escOrder(browser, engine) {
  const { ctx, page, logs } = await open(browser, { mock: "lightbox" });
  await step(engine, "Esc's order", async () => {
    // The box by a selection, with a comment written, so closing asks first
    await selectText(page, ".report-markdown p", { chars: [0, 8] });
    await page.waitForSelector(".report-selection-box");
    await page.keyboard.type("A comment");
    await page.keyboard.press("Meta+f");
    await page.keyboard.type("the");
    await page.locator(".report-media-enlarge").first().click();
    await page.waitForSelector(".report-lightbox");
    await page.keyboard.press("Meta+f");
    await page.keyboard.press("Meta+Equal");
    check(engine, "⌘F and ⌘+ do nothing in the enlarged view", "none", logs.some((l) => l.includes("text size")) ? "size" : "none");
    await page.keyboard.press("Meta+w");
    await page.waitForSelector(".report-dialog");
    const parts = async () =>
      page.evaluate(() =>
        [".report-dialog", ".report-lightbox", ".report-selection-box", ".report-search"].map((s) => (document.querySelector(s) ? 1 : 0)).join(""),
      );
    check(engine, "all four open: dialog, view, box, bar", "1111", await parts());
    check(engine, "the dialog's focus starts on Keep writing", "書き続ける", await page.evaluate(() => document.activeElement?.textContent ?? ""));
    await shot(page, engine, "esc-0-four-open");
    await page.keyboard.press("Meta+w");
    check(engine, "⌘W in the dialog does nothing more", "1111", await parts());
    const want = ["0111", "0011", "0001", "0000"];
    for (const [i, w] of want.entries()) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      check(engine, `Esc ${i + 1}`, w, await parts());
      await shot(page, engine, `esc-${i + 1}`);
    }
    await page.keyboard.press("Escape");
    check(engine, "a fifth Esc doesn't close the window", false, logs.some((l) => l.includes("[mock] report closed")));
    check(engine, "the comment is kept", true, await page.evaluate(() => document.body.innerText.includes("A comment")));
  });
  await ctx.close();
}

async function closing(browser, engine) {
  await step(engine, "⌘W", async () => {
    const { ctx, page, logs } = await open(browser);
    await page.keyboard.press("Meta+w");
    await page.waitForTimeout(100);
    check(engine, "⌘W with nothing written closes at once", true, logs.some((l) => l.includes("[mock] report closed")));
    await ctx.close();
  });
  await step(engine, "the dialog's keys", async () => {
    const { ctx, page, logs } = await open(browser);
    await page.locator("textarea").last().fill("A note");
    await page.keyboard.press("Meta+w");
    await page.waitForSelector(".report-dialog");
    await shot(page, engine, "dialog");
    const focused = () => page.evaluate(() => document.activeElement?.textContent ?? "");
    await page.keyboard.press("Tab");
    check(engine, "Tab: Discard", "捨てて閉じる", await focused());
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    check(engine, "Tab wraps round to Keep writing", "書き続ける", await focused());
    await page.keyboard.press("Shift+Tab");
    check(engine, "Shift+Tab goes back round to Send", "AI に送る", await focused());
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(100);
    check(engine, "Enter on Keep writing closes the dialog", 0, await page.locator(".report-dialog").count());
    check(engine, "and closes nothing else", false, logs.some((l) => l.includes("[mock] report")));
    check(engine, "the focus is back in the note", "A note", await page.evaluate(() => (document.activeElement)?.value ?? ""));
    await ctx.close();
  });
}

async function sizes(browser, engine) {
  const { ctx, page, logs } = await open(browser);
  await step(engine, "text size", async () => {
    for (const k of ["Meta+Equal", "Meta+Shift+Equal", "Meta+NumpadAdd", "Meta+Minus", "Meta+NumpadSubtract", "Meta+0"]) await page.keyboard.press(k);
    const said = logs.filter((l) => l.startsWith("[mock] text size")).map((l) => l.replace("[mock] text size ", ""));
    check(engine, "⌘= ⇧⌘= keypad+ ⌘− keypad− ⌘0", "larger larger larger smaller smaller reset", said.join(" "));
    // In a field, too
    await page.locator("textarea").last().focus();
    await page.keyboard.press("Meta+Minus");
    check(engine, "⌘− from the note field", 7, logs.filter((l) => l.startsWith("[mock] text size")).length);
  });
  await step(engine, "⌘A", async () => {
    await page.locator(".report-markdown h1").click();
    await page.keyboard.press("Meta+a");
    await page.waitForTimeout(100);
    // The range ⌘A leaves: the article's contents whole, nothing of the side list
    const whole = await page.evaluate(() => {
      const a = document.querySelector(".report-markdown");
      const r = getSelection()?.rangeCount ? getSelection().getRangeAt(0) : null;
      return !!r && r.startContainer === a && r.startOffset === 0 && r.endContainer === a && r.endOffset === a.childNodes.length;
    });
    check(engine, "⌘A outside a field selects the report's text only", true, whole);
    check(engine, "and opens no box", 0, await page.locator(".report-selection-box").count());
    await page.locator("textarea").last().fill("Some note");
    await page.locator("textarea").last().focus();
    await page.keyboard.press("Meta+a");
    const inField = await page.evaluate(() => {
      const f = document.activeElement;
      return f instanceof HTMLTextAreaElement ? f.value.slice(f.selectionStart, f.selectionEnd) : "";
    });
    check(engine, "⌘A in the note selects the note", "Some note", inField);
  });
  await ctx.close();
}

async function scrolling(browser, engine) {
  const { ctx, page } = await open(browser, { viewport: { width: 760, height: 360 } });
  await step(engine, "scroll keys", async () => {
    await page.locator(".report-markdown p").first().click();
    const at = () => page.evaluate(() => Math.round(document.querySelector(".report-body")?.scrollTop ?? 0));
    // Said when a key scrolls nothing: how far the report can scroll and where the focus is
    const where = () =>
      page.evaluate(() => {
        const b = document.querySelector(".report-body");
        return `(max ${b.scrollHeight - b.clientHeight}, focus ${document.activeElement?.tagName}.${document.activeElement?.className})`;
      });
    for (const [key, more] of [["PageDown", true], ["Home", false], ["ArrowDown", true], ["ArrowUp", false], ["Space", true], ["Shift+Space", false], ["End", true], ["PageUp", false]]) {
      const before = await at();
      await page.keyboard.press(key);
      // Page Down and Space scroll smoothly in Chromium
      await page.waitForTimeout(700);
      const after = await at();
      check(engine, `${key} scrolls the report`, more ? "down" : "up", after > before ? "down" : after < before ? "up" : `stays at ${after} ${await where()}`);
    }
  });
  await ctx.close();
}

/** The layout a text size gives: a window of w×h at a size is a page of w/size × h/size at device scale size */
async function sizeShots(browser, engine) {
  if (!SHOTS) return;
  for (const [name, size, w, h] of [
    ["80-wide", 0.8, 960, 720],
    ["80-least", 0.8, 420, 360],
    ["200-wide", 2, 960, 720],
    ["200-least", 2, 420, 360],
  ]) {
    await step(engine, `shot ${name}`, async () => {
      const { ctx, page } = await open(browser, { viewport: { width: Math.round(w / size), height: Math.round(h / size) }, scale: size });
      await page.keyboard.press("Meta+f");
      await page.keyboard.type("warm");
      await page.waitForTimeout(200);
      await shot(page, engine, `size-${name}`);
      // Nothing wider than the window: everything reachable by scrolling up and down
      const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      check(engine, `${name}: nothing past the window's width`, true, wide);
      await ctx.close();
    });
  }
  await step(engine, "200-least search", async () => {
    const { ctx, page } = await open(browser, { viewport: { width: 210, height: 180 }, scale: 2 });
    await page.keyboard.press("Meta+f");
    await page.keyboard.type("warm");
    await page.waitForTimeout(150);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Enter");
      await page.waitForTimeout(150);
      // The current match between the bar's bottom and the band's top, wholly
      const seen = await page.evaluate(() => {
        const r = CSS.highlights.get("report-search-current")?.values().next().value?.getBoundingClientRect();
        const bar = document.querySelector(".report-search")?.getBoundingClientRect();
        const band = document.querySelector(".report-compose")?.getBoundingClientRect();
        return !!r && !!bar && !!band && r.top >= bar.bottom && r.bottom <= band.top;
      });
      check(engine, `200-least: match ${i + 2} is seen under the bar, above the band`, true, seen);
      if (i === 0) await shot(page, engine, "size-200-least-search");
    }
    const room = await page.evaluate(() => {
      const bar = document.querySelector(".report-search").getBoundingClientRect();
      const band = document.querySelector(".report-compose").getBoundingClientRect();
      return Math.round(band.top - bar.bottom);
    });
    check(engine, "200-least: at least 3 lines (60 px) to read between the bar and the band", true, room >= 60 ? true : `${room} px`);
    await ctx.close();
  });
  await step(engine, "shot 200-least box", async () => {
    const { ctx, page } = await open(browser, { viewport: { width: 210, height: 180 }, scale: 2 });
    await page.evaluate(() => document.querySelector(".report-markdown p")?.scrollIntoView({ block: "start" }));
    await selectText(page, ".report-markdown p", { chars: [2, 12] });
    await page.waitForSelector(".report-selection-box");
    await shot(page, engine, "size-200-least-box");
    const fits = await page.evaluate(() => {
      const r = document.querySelector(".report-selection-box")?.getBoundingClientRect();
      return !!r && r.left >= 0 && r.right <= innerWidth;
    });
    check(engine, "200-least: the box by a selection fits across", true, fits);
    await page.keyboard.type("x");
    await page.keyboard.press("Meta+w");
    await page.waitForSelector(".report-dialog");
    await shot(page, engine, "size-200-least-dialog");
    const reach = await page.evaluate(() => {
      const d = document.querySelector(".report-dialog");
      return !!d && d.getBoundingClientRect().top >= 0 && d.getBoundingClientRect().left >= 0;
    });
    check(engine, "200-least: the dialog starts inside the window", true, reach);
    // The three buttons seen at once, inside the dialog and the window
    const buttons = await page.evaluate(() => {
      const d = document.querySelector(".report-dialog").getBoundingClientRect();
      return [...document.querySelectorAll(".report-dialog-actions button")]
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.top >= d.top && r.bottom <= d.bottom && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth).length;
    });
    check(engine, "200-least: the dialog's three buttons are seen at once", 3, buttons);
    await ctx.close();
  });
}

for (const engine of ENGINES) {
  const browser = await launch(engine);
  await searching(browser, engine);
  await escOrder(browser, engine);
  await closing(browser, engine);
  await sizes(browser, engine);
  await scrolling(browser, engine);
  await sizeShots(browser, engine);
  await browser.close();
}

console.log("| engine | check | expected | found | |\n|---|---|---|---|---|");
console.log(rows.join("\n"));
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
