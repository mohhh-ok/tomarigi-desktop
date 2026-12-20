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
// withdrawn, copied-all and copied-all-back (its "Copy all" just pressed, and after COPIED_MS: exits 1 when the label
// didn't change or didn't come back), send-failed (a draft whose send couldn't be written), images and media (shown and not included),
// images-withdrawn (the images report after the AI stopped waiting: no media can be dragged), remote,
// remote-fetching and remote-failed (images on the network: before the button, while fetching, some not shown),
// attachments-one (one image on a comment), attachments (an image and a PDF on a comment, a folder and a copy running on
// the note, a refusal), attachments-drop (files dragged over the note), attachments-withdrawn, many (eight comments, so
// the side list scrolls under the note's block), buttons, buttons-pressed, buttons-edited, buttons-withdrawn (R25: the buttons report, two
// pressed, the first then edited, withdrawn with one pressed); read, read-written, read-old (R26: the read button at the
// end, nothing written / a button's comment written, so the line under it shows / an older agent's 「よんだ」 beside it;
// named only); default all), SIZES (WxH, comma-separated, default 760x680,480x640),
// QUERY (added to the mock's query, e.g. mockList=buttons,sample for the list of reports), SHOT_LANG (ja or en, default ja), ENGINE (chromium or webkit), DPR (default 2), END=1 (scrolled to the end), GREY=1 (in greyscale, `-grey` added to the name).
// Writes <OUT>/report-<engine>-<lang>-<state>-<W>x<H>[-end].png and prints each path
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { launch, mockPath, mockSite, routeMock, selectText } from "./mock-browser.mjs";
import { COPIED_MS } from "../src/lib/copy-status.ts";

const { DIST, ORIGIN } = mockSite("report-shot", { dev: true });
const OUT = process.env.OUT ?? "/tmp/tomarigi-desktop/report-shots";
const REMOTE = ["remote", "remote-fetching", "remote-failed"];
const ATTACHMENTS = ["attachments-one", "attachments", "attachments-drop", "attachments-withdrawn"];
const BOX = ["selected", "selected-low", "copied", "editing", "confirmed", "all-deleted"];
// "Copy all" in the withdrawn report: just pressed, and once its time has passed (it must say its label again)
const COPY_ALL = ["copied-all", "copied-all-back"];
const BUTTONS = ["buttons", "buttons-pressed", "buttons-edited", "buttons-withdrawn"];
const ALL = ["sample", "selected", "selected-low", "copied", "editing", "confirmed", "all-deleted", "draft", "deleted", "asking", "withdrawn", ...COPY_ALL, "send-failed", "images", "images-withdrawn", "media", ...REMOTE, "many", ...ATTACHMENTS, ...BUTTONS];
// Closing one report from its row and every report from the window (R24): the list with each row's close button (one
// hovered), the window's close dialog (some written, none written, one report), a withdrawn report with something
// written asked about, and the narrow window's panel. Not in ALL: STATES names them
const R24 = {
  "list-close": "mockList=sample,draft,withdrawn",
  "list-close-hover": "mockList=sample,draft,withdrawn",
  "list-close-narrow": "mockList=sample,draft,withdrawn&mockListOpen=1",
  "close-all": "mockList=sample,draft,withdrawn&mockAsk=all",
  "close-all-none": "mockList=sample,images-withdrawn&mockAsk=all",
  "close-all-one": "mockList=sample&mockAsk=all",
  "withdrawn-ask": "mockList=sample,withdrawn&mockShown=2&mockAsk=row",
};
// The read button at the end of the report (R26), scrolled so it is in sight: nothing written, a comment written (the
// line under it shows), and an older agent's 「よんだ」 button beside it. Not in ALL: STATES names them
const READ = { read: "read", "read-written": "read", "read-old": "read-old" };
const STATES = (process.env.STATES ?? ALL.join(",")).split(",");
const SIZES = (process.env.SIZES ?? "760x680,480x640").split(",").map((s) => s.split("x").map(Number));
const LANG = process.env.SHOT_LANG === "en" ? "en" : "ja";
const ENGINE = process.env.ENGINE ?? "chromium";
const DPR = Number(process.env.DPR ?? 2);
mkdirSync(OUT, { recursive: true });
const failed = [];

// Selects the text of the first table cell holding "2.4 s", as a user's drag would. low: the lowest block of the report
// still in sight (above the band, narrow) instead, so the box has no room under it
async function selectCell(page, low = false) {
  await page.evaluate((low) => {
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
    el.dataset.shotSelect = "";
  }, low);
  await selectText(page, "[data-shot-select]");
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
      const mockReport = READ[state] ??
        (state === "deleted"
          ? "draft"
          : COPY_ALL.includes(state)
            ? "withdrawn"
          : ["draft", "asking", "withdrawn", "send-failed", "images", "images-withdrawn", "media", ...REMOTE, "many", ...ATTACHMENTS].includes(state)
            ? state
            : BUTTONS.includes(state)
              ? (state === "buttons-withdrawn" ? state : "buttons")
              : "sample");
      // QUERY adds to the mock's query, e.g. `mockList=<kind>,…` for the list of reports at the left (R21), which the mock shows only with it
      const query = R24[state] ?? `mockReport=${mockReport}${process.env.QUERY ? `&${process.env.QUERY}` : ""}`;
      await page.goto(`${ORIGIN}${mockPath(`view=report&${query}`)}`);
      if (state === "list-close-hover" && w >= 960) await page.hover('.report-list-item[data-report="mock-2"] .report-list-row-close');
      await page.waitForSelector(".report-markdown h1", { timeout: 15000 });
      if (BOX.includes(state)) {
        await selectCell(page, state === "selected-low");
        await page.waitForSelector(".report-selection-box");
        if (state === "copied") await page.click(".report-copy-by-selection");
        if (["editing", "confirmed", "all-deleted"].includes(state))
          await page.keyboard.type(LANG === "ja" ? "これは初回の読み込みを含みますか？" : "Does this include the first read?");
        if (state === "confirmed" || state === "all-deleted") await page.keyboard.press("Enter");
        if (state === "all-deleted") await page.click(".report-comment .report-comment-delete");
      }
      if (state === "deleted") await page.click('.report-comment[data-comment="c1"] .report-comment-delete');
      // Buttons the agent put in the report (R25): a go, a no and an other pressed (進めて, 待って, B にする), and one in a
      // cell; edited, the first's text changed
      if (state === "buttons-pressed" || state === "buttons-edited") {
        for (const n of [0, 1, 3, 4]) await page.click(`.report-button[data-button="${n}"]`);
        if (state === "buttons-edited") {
          await page.click(".report-comment .report-comment-text");
          await page.locator(".report-comment-input").fill(LANG === "ja" ? "進めて。ただし夕方に" : "Go ahead, but in the evening");
          await page.keyboard.press("Enter");
        }
        await page.mouse.move(0, 0);
      }
      if (state === "read-written") await page.click('.report-button[data-button="0"]');
      if (READ[state]) {
        await page.mouse.move(0, 0);
        await page.evaluate(() => document.querySelector(".report-read")?.scrollIntoView({ block: "center" }));
      }
      if (COPY_ALL.includes(state)) {
        const button = page.locator(".report-actions .report-primary");
        const label = await button.innerText();
        await button.click();
        await page.waitForTimeout(150);
        const said = await button.innerText();
        if (said === label) failed.push(`${state} ${w}x${h}: "Copy all" still says "${said}" after the press`);
        if (state === "copied-all-back") {
          await page.waitForTimeout(COPIED_MS);
          const back = await button.innerText();
          if (back !== label) failed.push(`${state} ${w}x${h}: "Copy all" says "${back}" ${COPIED_MS} ms after the press`);
        }
      }
      // Narrow, the side list is under the report: the attachments are what these states are shot for
      if (ATTACHMENTS.includes(state) && w < 720)
        await page.evaluate(() => document.querySelector(".report-side")?.scrollIntoView({ block: "start" }));
      // END=1: scrolled to the end, where the side list ends (under the report in a narrow window)
      if (process.env.END === "1") {
        await page.evaluate(() => {
          for (const el of document.querySelectorAll(".report-columns, .report-body, .report-side")) el.scrollTop = el.scrollHeight;
        });
      }
      // GREY=1: the page in greyscale, to see what tells states and kinds apart without colour
      if (process.env.GREY === "1") await page.addStyleTag({ content: "html { filter: grayscale(1); }" });
      await page.waitForTimeout(300);
      const end = process.env.END === "1" ? "-end" : "";
      const grey = process.env.GREY === "1" ? "-grey" : "";
      const file = join(OUT, `report-${ENGINE}-${LANG}-${state}-${w}x${h}${end}${grey}.png`);
      await page.screenshot({ path: file });
      console.log(file);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
if (failed.length) {
  for (const f of failed) console.error(`FAIL ${f}`);
  process.exit(1);
}
