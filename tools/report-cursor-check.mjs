// Checks the mouse cursor over each part of the reports' UI (docs/design/reports.md R6): the hand on what is pressed, the
// text cursor on the report and the fields, not-allowed on the send button while it can't be pressed, the arrow on the
// rest. Reads the computed `cursor` of the app's own parts in the mock, in Chromium and WebKit, and prints a table of
// expected and found. Headless, from a dev-flavoured `vite build` (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-cursor-check.mjs
// Also checks the caret in the note and comment fields once focused (computed caret-color, focus). Env: ENGINES (default
// chromium,webkit), OUT (also writes the table there as Markdown), CARET_SHOTS (a folder for a shot of each field with its
// caret). Exits 1 when any part differs
import { writeFileSync } from "node:fs";
import { launch, mockSite, openMock, selectText } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-cursor", { dev: true });
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");

// Scene → [what the user sees, selector, expected cursor]
const SCENES = [
  {
    name: "window, nothing written",
    query: "view=report&mockReport=sample",
    parts: [
      ["report paragraph", ".report-markdown p", "text"],
      ["report heading", ".report-markdown h2", "text"],
      ["table cell", ".report-markdown td", "text"],
      ["code", ".report-markdown pre", "text"],
      ["a code block's Copy", ".report-code-copy", "pointer"],
      ["link in the report", ".report-markdown a", "pointer"],
      ["image as alt text", ".report-image-alt", "text"],
      ["Comments heading", ".report-side-heading", "default"],
      ["how to comment (no comment yet)", ".report-select-hint-list", "default"],
      ["note label", ".report-note .report-side-heading", "default"],
      ["note field", ".report-note textarea", "text"],
      ["what Enter does in the note", ".report-note-keys", "default"],
      ["what sending needs", ".report-send-hint", "default"],
      ["Send to AI, nothing written", ".report-primary", "not-allowed"],
    ],
  },
  {
    name: "window, images",
    query: "view=report&mockReport=images",
    parts: [
      // An image is dragged onto a comment by its tab only (R15), in a link too; the image itself is no handle
      ["image", '.report-markdown [data-media="1.png"] > .report-image', "default"],
      ["image's tab", '.report-markdown p > [data-media="1.png"] > .report-media-handle', "grab"],
      ["image's tab name", '.report-markdown p > [data-media="1.png"] .report-media-handle-name', "grab"],
      ["image in a line", '.report-markdown [data-media="2.svg"] > .report-image', "default"],
      ["image in a line, its tab", '.report-markdown [data-media="2.svg"] > .report-media-handle', "grab"],
      ["image inside a link", ".report-markdown a .report-image", "pointer"],
      ["image inside a link, its tab", ".report-markdown a .report-media-handle", "grab"],
      // The button that enlarges it (R18), over a block image's corner and beside a tab in a line
      ["enlarge button on an image", '.report-markdown p > [data-media="1.png"] > .report-media-enlarge', "pointer"],
      ["enlarge button on an image in a line", '.report-markdown [data-media="2.svg"] > .report-media-enlarge', "pointer"],
      ["enlarge button on a linked image", ".report-markdown a .report-media-enlarge", "pointer"],
      ["image not included, alt text", ".report-image-alt", "text"],
      ["why it wasn't included", ".report-image-note", "text"],
    ],
  },
  {
    name: "window, images, AI no longer waits",
    query: "view=report&mockReport=images-withdrawn",
    parts: [
      ["image", '.report-markdown [data-media="1.png"] > .report-image', "default"],
      ["image's tab", '.report-markdown [data-media="1.png"] > .report-media-handle', "default"],
      ["image inside a link", ".report-markdown a .report-image", "pointer"],
      ["image inside a link, its tab", ".report-markdown a .report-media-handle", "default"],
    ],
  },
  {
    name: "window, audio and video",
    query: "view=report&mockReport=media",
    parts: [
      ["video player", ".report-video", "default"],
      ["audio player", ".report-audio", "default"],
      // A player is dragged by its tab (R15)
      ["video's tab", '[data-media-kind="video"].report-media-block > .report-media-handle', "grab"],
      ["video's tab name", '[data-media-kind="video"].report-media-block .report-media-handle-name', "grab"],
      ["audio's tab", '[data-media-kind="audio"] > .report-media-handle', "grab"],
      ["enlarge button on a video", '[data-media-kind="video"].report-media-block > .report-media-enlarge', "pointer"],
      ["why it wasn't included", ".report-image-note", "text"],
    ],
  },
  {
    name: "window, attachments",
    query: "view=report&mockReport=attachments",
    parts: [
      ["attach button on a comment", ".report-comment .report-attach", "pointer"],
      ["attach button by Send to AI (the note's)", ".report-actions .report-attach", "pointer"],
      ["attachment row", ".report-attachment", "default"],
      ["attachment thumbnail", ".report-attachment-icon", "default"],
      ["attachment name", ".report-attachment-name", "default"],
      ["attachment size", ".report-attachment-size", "default"],
      ["remove an attachment", ".report-attachment-remove", "pointer"],
      ["copy's progress", ".report-attachment-progress", "default"],
      ["why a file wasn't attached", ".report-attachment-refused", "default"],
      ["Send to AI while copying", ".report-primary", "not-allowed"],
    ],
  },
  {
    name: "window, text selected",
    query: "view=report&mockReport=sample",
    select: true,
    parts: [
      ["the box by the selection", ".report-selection-box", "default"],
      ["its field", ".report-selection-box textarea", "text"],
      ["what Enter does there", ".report-selection-box .report-note-keys", "default"],
      ["Copy", ".report-copy-by-selection", "pointer"],
      ["attach button in the box", ".report-selection-box .report-attach", "pointer"],
      ["confirm", ".report-selection-box-confirm", "pointer"],
    ],
  },
  {
    name: "window, comments written",
    query: "view=report&mockReport=draft",
    parts: [
      ["quoted text (shows its place in the report)", ".report-quote", "pointer"],
      ["commented text in the report", ".report-markdown mark.report-mark", "pointer"],
      ["what sending does", ".report-send-hint", "default"],
      ["comment (opens editing)", ".report-comment-text", "pointer"],
      ["Delete / Edit", ".report-comment-tools .report-secondary", "pointer"],
      ["Send to AI", ".report-primary", "pointer"],
    ],
  },
  {
    name: "window, editing a comment",
    query: "view=report&mockReport=draft",
    click: ".report-comment-text",
    parts: [
      ["comment field", ".report-comment-input", "text"],
      ["Done", ".report-comment-tools .report-secondary", "pointer"],
    ],
  },
  {
    name: "window, close dialog",
    query: "view=report&mockReport=asking",
    parts: [
      ["dialog question", ".report-dialog-title", "default"],
      ["dialog detail", ".report-dialog-detail", "default"],
      ["Keep writing / Discard", ".report-dialog .report-secondary", "pointer"],
      ["dialog Send to AI", ".report-dialog .report-primary", "pointer"],
    ],
  },
  {
    name: "window, AI no longer waits",
    query: "view=report&mockReport=withdrawn",
    parts: [
      ["notice", ".report-notice", "default"],
      ["comment (can't be edited)", ".report-comment-text", "default"],
      ["Close", ".report-actions .report-secondary", "pointer"],
      ["Copy all", ".report-actions .report-primary", "pointer"],
    ],
  },
  {
    name: "window, buttons the agent put in the report (R25)",
    query: "view=report&mockReport=buttons",
    click: '.report-button[data-button="0"]',
    parts: [
      ["a button pressed", '.report-button[aria-pressed="true"]', "pointer"],
      ["a button not pressed", '.report-button[aria-pressed="false"]', "pointer"],
      ["the sign on its card", ".report-comment-from-button", "default"],
    ],
  },
  {
    name: "window, buttons, AI no longer waits",
    query: "view=report&mockReport=buttons-withdrawn",
    parts: [["a button that can't be pressed (R6: not-allowed on a disabled button)", ".report-button", "not-allowed"]],
  },
  {
    name: "window, the read button at the end (R26)",
    query: "view=report&mockReport=read",
    click: '.report-button[data-button="0"]',
    parts: [
      ["the read button", ".report-read-button", "pointer"],
      ["the line under it", ".report-read-written", "default"],
    ],
  },
  {
    name: "window, the read button while attachments copy (R26)",
    query: "view=report&mockReport=attachments",
    parts: [["the read button, disabled (R6: not-allowed on a disabled button)", ".report-read-button", "not-allowed"]],
  },
  {
    name: "Garden, 5 reports",
    query: "preset=same-project&reports=5",
    parts: [
      ["report line", ".report-line-link", "pointer"],
      ["「ほか N 件」", ".report-line-more", "pointer"],
    ],
  },
  {
    name: "Concierge tab, 5 reports",
    query: "preset=same-project&tab=concierge&reports=5",
    parts: [["report line", ".report-line-link", "pointer"]],
  },
];

const rows = [];
let failed = 0;
for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    for (const scene of SCENES) {
      const { ctx, page } = await openMock(browser, { origin: ORIGIN, dist: DIST, query: scene.query, viewport: { width: 760, height: 680 }, wait: null, settle: 0 });
      await page.waitForSelector(scene.parts[0][1].split(" ")[0], { timeout: 15000 }).catch(() => {});
      if (scene.select) await selectText(page, ".report-markdown td");
      if (scene.click) await page.click(scene.click);
      if (scene.hover) await page.hover(scene.hover);
      for (const [what, selector, want] of scene.parts) {
        // "under:<selector>": the cursor of what the pointer reaches at the middle of that part (one that lets it through)
        if (selector.startsWith("under:")) {
          const found = await page.evaluate((sel) => {
            const r = document.querySelector(sel)?.getBoundingClientRect();
            const el = r && r.width ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
            return el ? getComputedStyle(el).cursor : "(missing)";
          }, selector.slice("under:".length));
          const ok = found === want;
          if (!ok) failed++;
          rows.push(`| ${engine} | ${scene.name} | ${what} | ${want} | ${found} | ${ok ? "OK" : "NG"} |`);
          continue;
        }
        const el = page.locator(selector).first();
        await el.waitFor({ timeout: 10000 }).catch(() => {});
        const found = (await el.count()) ? await el.evaluate((e) => getComputedStyle(e).cursor) : "(missing)";
        const ok = found === want;
        if (!ok) failed++;
        rows.push(`| ${engine} | ${scene.name} | ${what} | ${want} | ${found} | ${ok ? "OK" : "NG"} |`);
      }
      await ctx.close();
    }
    // The caret (the line where typed text goes) in each field once focused and typed into: its computed color isn't
    // transparent, and the field is focused. A shot of each with the caret shown goes to CARET_SHOTS when set
    for (const [what, query, click, field] of [
      ["note field", "view=report&mockReport=sample", null, ".report-note textarea"],
      ["comment field", "view=report&mockReport=draft", ".report-comment-text", ".report-comment-input"],
    ]) {
      const { ctx, page } = await openMock(browser, { origin: ORIGIN, dist: DIST, query, viewport: { width: 760, height: 680 }, scale: 2, wait: null, settle: 0 });
      if (click) await page.click(click);
      await page.click(field);
      await page.keyboard.press("End");
      await page.keyboard.type("ab");
      const s = await page.$eval(field, (e) => ({ focused: document.activeElement === e, caret: getComputedStyle(e).caretColor }));
      const ok = s.focused && !/transparent|rgba\(.*, 0\)$/.test(s.caret);
      if (!ok) failed++;
      rows.push(`| ${engine} | caret | ${what} | focused, visible color | ${s.focused ? "focused" : "not focused"}, ${s.caret} | ${ok ? "OK" : "NG"} |`);
      if (process.env.CARET_SHOTS) {
        const box = await page.locator(field).boundingBox();
        const file = `${process.env.CARET_SHOTS}/caret-${engine}-${what.replace(" ", "-")}.png`;
        await page.screenshot({ path: file, clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 60) }, caret: "initial" });
      }
      await ctx.close();
    }
    // The box by a selection has the caret in its field as it opens, with nothing clicked (R6)
    {
      const { ctx, page } = await openMock(browser, {
        origin: ORIGIN,
        dist: DIST,
        query: "view=report&mockReport=sample",
        viewport: { width: 760, height: 680 },
        scale: 2,
        wait: ".report-markdown td",
        settle: 0,
      });
      await selectText(page, ".report-markdown td");
      const field = ".report-selection-box textarea";
      await page.waitForSelector(field);
      const s = await page.$eval(field, (e) => ({ focused: document.activeElement === e, caret: getComputedStyle(e).caretColor }));
      const ok = s.focused && !/transparent|rgba\(.*, 0\)$/.test(s.caret);
      if (!ok) failed++;
      rows.push(`| ${engine} | caret | the box's field, as it opens | focused, visible color | ${s.focused ? "focused" : "not focused"}, ${s.caret} | ${ok ? "OK" : "NG"} |`);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}
const table =["| engine | scene | part | expected | found | |", "|---|---|---|---|---|---|", ...rows].join("\n");
console.log(table);
if (process.env.OUT) writeFileSync(process.env.OUT, `${table}\n`);
process.exit(failed ? 1 : 0);
