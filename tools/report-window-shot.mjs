// Shoots the mock's report window in each of its states (docs/design/reports.md "dev:web and the mock"), for a UI check.
// Headless, from a dev-flavoured `vite build` output (reports are in dev runs only, so NODE_ENV=development), with no dev
// server or port (setup: tools/README.md "Playwright"):
//   NODE_ENV=development bunx vite build --outDir /tmp/tomarigi-desktop/dist-dev
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/report-shots \
//     node tools/report-window-shot.mjs
// Env: STATES (comma-separated: sample, selected (text selected, the Comment button by it), editing (a new comment being
// written), confirmed (that comment kept by Enter), all-deleted (that comment then deleted, its undo shown), draft (two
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
const ALL = ["sample", "selected", "editing", "confirmed", "all-deleted", "draft", "deleted", "asking", "withdrawn", "send-failed", "images", "media", ...REMOTE, "many", ...ATTACHMENTS];
const STATES = (process.env.STATES ?? ALL.join(",")).split(",");
const SIZES = (process.env.SIZES ?? "760x680,480x640").split(",").map((s) => s.split("x").map(Number));
const LANG = process.env.SHOT_LANG === "en" ? "en" : "ja";
const ENGINE = process.env.ENGINE ?? "chromium";
const DPR = Number(process.env.DPR ?? 2);
const ORIGIN = "http://tomarigi.report-shot";
mkdirSync(OUT, { recursive: true });

// Selects the text of the first table cell holding "2.4 s", as a user's drag would
async function selectCell(page) {
  await page.evaluate(() => {
    const cell = [...document.querySelectorAll(".report-markdown td")].find((td) => td.textContent === "2.4 s");
    const range = document.createRange();
    range.selectNodeContents(cell);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  const box = await page.locator(".report-markdown td", { hasText: "2.4 s" }).first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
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
      const mockReport =
        state === "deleted"
          ? "draft"
          : ["draft", "asking", "withdrawn", "send-failed", "images", "media", ...REMOTE, "many", ...ATTACHMENTS].includes(state)
            ? state
            : "sample";
      await page.goto(`${ORIGIN}${mockPath(`view=report&mockReport=${mockReport}`)}`);
      await page.waitForSelector(".report-markdown h1", { timeout: 15000 });
      if (["selected", "editing", "confirmed", "all-deleted"].includes(state)) {
        await selectCell(page);
        await page.waitForSelector(".report-comment-float");
        if (state !== "selected") {
          await page.click(".report-comment-float");
          await page.keyboard.type(LANG === "ja" ? "これは初回の読み込みを含みますか？" : "Does this include the first read?");
        }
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
