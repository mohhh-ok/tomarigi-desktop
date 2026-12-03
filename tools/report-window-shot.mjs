// Shoots the mock's report window in each of its states (docs/design/reports.md "dev:web and the mock"), for a UI check.
// Headless, from a dev-flavoured `vite build` output (reports are in dev runs only, so NODE_ENV=development), with no dev
// server or port (setup: tools/README.md "Playwright"):
//   NODE_ENV=development bunx vite build --outDir /tmp/tomarigi-desktop/dist-dev
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/report-shots \
//     node tools/report-window-shot.mjs
// Env: STATES (comma-separated: sample, selected (text selected, the box by it), selected-low (the same near the bottom, the
// box above it), copied (Copy pressed in the box), editing (a new comment being written in the box),
// confirmed (that comment kept by Enter), all-deleted (that comment then deleted, its undo shown), draft (two
// comments and a note), deleted (a comment just deleted, its undo shown), asking (the close dialog over a draft),
// withdrawn, send-failed (a draft whose send couldn't be written), images and media (shown and not included), remote,
// remote-fetching and remote-failed (images on the network: before the button, while fetching, some not shown),
// attachments-one (one image on a comment), attachments (an image and a PDF on a comment, a folder and a copy running on
// the note, a refusal), attachments-drop (files dragged over the note), attachments-withdrawn, many (eight comments, so
// the side list scrolls under the note's block); default all), SIZES (WxH, comma-separated, default 760x680,480x640),
// SHOT_LANG (ja or en, default ja), ENGINE (chromium or webkit), DPR (default 2), END=1 (scrolled to the end).
// Writes <OUT>/report-<engine>-<lang>-<state>-<W>x<H>[-end].png and prints each path
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { launch, mockPath, routeMock } from "./mock-browser.mjs";

const DIST = process.env.DIST;
if (!DIST) throw new Error("DIST=<a NODE_ENV=development vite build --outDir directory> is required");
const OUT = process.env.OUT ?? "/tmp/tomarigi-desktop/report-shots";
const REMOTE = ["remote", "remote-fetching", "remote-failed"];
const ATTACHMENTS = ["attachments-one", "attachments", "attachments-drop", "attachments-withdrawn"];
const BOX = ["selected", "selected-low", "copied", "editing", "confirmed", "all-deleted"];
const ALL = ["sample", "selected", "selected-low", "copied", "editing", "confirmed", "all-deleted", "draft", "deleted", "asking", "withdrawn", "send-failed", "images", "media", ...REMOTE, "many", ...ATTACHMENTS];
const STATES = (process.env.STATES ?? ALL.join(",")).split(",");
const SIZES = (process.env.SIZES ?? "760x680,480x640").split(",").map((s) => s.split("x").map(Number));
const LANG = process.env.SHOT_LANG === "en" ? "en" : "ja";
const ENGINE = process.env.ENGINE ?? "chromium";
const DPR = Number(process.env.DPR ?? 2);
const ORIGIN = "http://tomarigi.report-shot";
mkdirSync(OUT, { recursive: true });

// Selects the text of the first table cell holding "2.4 s", as a user's drag would. low: the lowest block of the report
// still in sight (above the band, narrow) instead, so the box has no room under it
async function selectCell(page, low = false) {
  const at = await page.evaluate((low) => {
    let el = [...document.querySelectorAll(".report-markdown td")].find((td) => td.textContent === "2.4 s");
    if (low) {
      const narrow = matchMedia("(max-width: 719px)").matches;
      const scroller = document.querySelector(narrow ? ".report-columns" : ".report-body");
      const band = narrow ? document.querySelector(".report-compose").offsetHeight : 0;
      const bottom = Math.min(scroller.getBoundingClientRect().bottom, innerHeight - band) - 10;
      const seen = [...document.querySelectorAll(".report-markdown :is(p, li, td)")].filter(
        (e) => e.getBoundingClientRect().bottom <= bottom && e.textContent.trim(),
      );
      el = seen.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const r = range.getClientRects()[0];
    return { x: r.left + 4, y: r.top + r.height / 2 };
  }, low);
  await page.mouse.move(at.x, at.y);
  await page.mouse.up();
}

const browser = await launch(ENGINE);
try {
  for (const [w, h] of SIZES) {
    for (const state of STATES) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        deviceScaleFactor: DPR,
        locale: LANG === "en" ? "en-US" : "ja-JP",
      });
      const page = await ctx.newPage();
      await routeMock(page, ORIGIN, DIST);
      // The shot's origin isn't a secure context, so it has no clipboard: one that keeps what is copied stands in
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async (text) => void (window.__copied = text), readText: async () => window.__copied ?? "" },
        });
      });
      const mockReport =
        state === "deleted"
          ? "draft"
          : ["draft", "asking", "withdrawn", "send-failed", "images", "media", ...REMOTE, "many", ...ATTACHMENTS].includes(state)
            ? state
            : "sample";
      await page.goto(`${ORIGIN}${mockPath(`view=report&mockReport=${mockReport}`)}`);
      await page.waitForSelector(".report-markdown h1", { timeout: 15000 });
      if (BOX.includes(state)) {
        await selectCell(page, state === "selected-low");
        await page.waitForSelector(".report-selection-box");
        if (state === "copied") await page.click(".report-selection-box .report-copy");
        if (["editing", "confirmed", "all-deleted"].includes(state))
          await page.keyboard.type(LANG === "ja" ? "これは初回の読み込みを含みますか？" : "Does this include the first read?");
        if (state === "confirmed" || state === "all-deleted") await page.keyboard.press("Enter");
        if (state === "all-deleted") await page.click(".report-comment .report-comment-delete");
      }
      if (state === "deleted") await page.click('.report-comment[data-comment="c1"] .report-comment-delete');
      // Narrow, the side list is under the report: the attachments are what these states are shot for
      if (ATTACHMENTS.includes(state) && w < 720)
        await page.evaluate(() => document.querySelector(".report-side")?.scrollIntoView({ block: "start" }));
      // END=1: scrolled to the end, where the side list ends (under the report in a narrow window)
      if (process.env.END === "1") {
        await page.evaluate(() => {
          for (const el of document.querySelectorAll(".report-columns, .report-body, .report-side")) el.scrollTop = el.scrollHeight;
        });
      }
      await page.waitForTimeout(300);
      const end = process.env.END === "1" ? "-end" : "";
      const file = join(OUT, `report-${ENGINE}-${LANG}-${state}-${w}x${h}${end}.png`);
      await page.screenshot({ path: file });
      console.log(file);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
