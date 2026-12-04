// Checks dragging a media of the report onto a comment or the note (docs/design/reports.md "Dragging the report's
// media (R15)") in the mock, in Chromium and WebKit, wide and narrow: each target attaches it (the mock's row shows and
// `[mock] attach` is logged), each kind of part of the report's text with no comment makes a new comment on that part
// with the quote and lines the agent gets, a margin between parts and outside the window attach nothing, the target is outlined only
// while over one, the page scrolls at its edges but not over a target, a player's own controls and a selection across
// an image don't start a drag, a click on a linked image still opens it, and a withdrawn report starts none. Headless,
// from a dev-flavoured `vite build` (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-media-drag-check.mjs
// Env: ENGINES (default chromium,webkit), SHOTS (a folder for shots while dragging and after dropping). Exits 1 when any
// check fails
import { mkdirSync } from "node:fs";
import { launch, mockPath, routeMock, selectText } from "./mock-browser.mjs";

const DIST = process.env.DIST;
if (!DIST) throw new Error("DIST=<a NODE_ENV=development vite build --outDir directory> is required");
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = "http://tomarigi.report-media-drag";
const SIZES = { wide: { width: 960, height: 720 }, narrow: { width: 600, height: 720 } };

const rows = [];
let failed = 0;
const check = (engine, size, what, want, found) => {
  const ok = String(want) === String(found);
  if (!ok) failed++;
  rows.push(`| ${engine} | ${size} | ${what} | ${want} | ${found} | ${ok ? "OK" : "NG"} |`);
};

/** Runs one scene; a scene that throws is a failed row with what it was waiting for, and the others still run */
async function step(engine, size, scene) {
  try {
    await scene();
  } catch (e) {
    failed++;
    rows.push(`| ${engine} | ${size} | (scene stopped) | — | ${String(e.message).split("\n")[0]} at ${String(e.stack).match(/check\.mjs:(\d+)/)?.[1]} | NG |`);
  }
}

async function open(browser, query, size) {
  const ctx = await browser.newContext({ viewport: SIZES[size], locale: "ja-JP" });
  const page = await ctx.newPage();
  const logs = [];
  // What the mock's send logs: the result the agent would get
  const sent = [];
  page.on("console", (m) => {
    logs.push(m.text());
    if (m.text().startsWith("[mock] report sent")) sent.push(m.args()[1]?.jsonValue());
  });
  await routeMock(page, ORIGIN, DIST);
  await page.goto(`${ORIGIN}${mockPath(query)}`);
  await page.waitForSelector(".report-markdown");
  await page.waitForTimeout(300);
  return { ctx, page, logs, sent };
}

const attaches = (logs) => logs.filter((l) => l.startsWith("[mock] attach"));

async function center(page, selector) {
  const el = page.locator(selector).first();
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Presses at `from`, moves past the 4 px a drag needs, then to `to`; lets go unless `hold` */
async function drag(page, from, to, { hold = false } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 6, from.y + 6, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  if (!hold) await page.mouse.up();
  await page.waitForTimeout(150);
}

/** A comment on the first paragraph, written in the box by its selection and confirmed with Enter */
async function makeComment(page) {
  await selectText(page, ".report-markdown p", { nth: 0 });
  await page.waitForSelector(".report-selection-box textarea");
  await page.keyboard.type("see this");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".report-comment");
  await page.waitForTimeout(200);
}

/** A point on the article's margin between its first two paragraphs, where no part is; in the middle of the view, away
 * from the edges where a held media scrolls the page */
async function gapPoint(page) {
  await page.$eval(".report-markdown p", (p) => p.scrollIntoView({ block: "center" }));
  return page.evaluate(() => {
    const p = document.querySelector(".report-markdown p");
    const a = p.getBoundingClientRect();
    const b = p.nextElementSibling.getBoundingClientRect();
    return { x: a.left + 40, y: (a.bottom + b.top) / 2 };
  });
}

/** The middle of the first line of `text` inside the element `selector` names, scrolled into view */
async function textPoint(page, selector, text) {
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  return page.evaluate(
    ([selector, text]) => {
      const el = document.querySelector(selector);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.data.indexOf(text);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + text.length);
        const b = r.getClientRects()[0];
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      }
      throw new Error(`no "${text}" in ${selector}`);
    },
    [selector, text],
  );
}

const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined);
const IMAGE = ".report-markdown p > .report-image";

for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    for (const size of Object.keys(SIZES)) {
      // An image onto the note, its outline and chip while over it, its row after
      await step(engine, size, async () => {
        const { ctx, page, logs } = await open(browser, "view=report&mockReport=images", size);
        const from = await center(page, IMAGE);
        const note = await center(page, ".report-note");
        await drag(page, from, note, { hold: true });
        check(engine, size, "image over the note: the ghost follows", 1, await page.locator(".report-media-ghost").count());
        check(engine, size, "image over the note: the note outlined", 1, await page.locator(".report-note.report-drop-target").count());
        await shot(page, `${engine}-${size}-image-over-note`);
        await page.mouse.move(...Object.values(await gapPoint(page)), { steps: 6 });
        const gap = await gapPoint(page);
        await page.mouse.move(gap.x, gap.y, { steps: 2 });
        const outlined = await page.evaluate(([x, y]) => {
          const under = document.elementFromPoint(x, y);
          const found = [...document.querySelectorAll(".report-drop-target")].map((e) => e.className);
          return found.length ? `${found.join(";")} (under: ${under?.tagName} ${under?.className})` : "none";
        }, [gap.x, gap.y]);
        check(engine, size, "image over the margin between two parts: nothing outlined", "none", outlined);
        await page.mouse.move(note.x, note.y, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(200);
        check(engine, size, "image dropped on the note: attached to the note", 'note {"media":"1.png","alt":"scan time by week"}', attaches(logs).at(-1)?.replace("[mock] attach ", ""));
        check(engine, size, "image dropped on the note: its row", "chart.png", (await page.locator(".report-attachment-name").allTextContents()).join(","));
        check(engine, size, "after the drop: no ghost, no outline", "0,0", `${await page.locator(".report-media-ghost").count()},${await page.locator(".report-drop-target").count()}`);
        await shot(page, `${engine}-${size}-image-dropped-on-note`);
        await ctx.close();
      });
      // Onto a comment in the side list, onto its mark, into the box by a selection; on the report's text and outside
      // the window nothing; Esc ends a drag with nothing attached
      await step(engine, size, async () => {
        const { ctx, page, logs } = await open(browser, "view=report&mockReport=images", size);
        await makeComment(page);
        const id = await page.locator(".report-comment").first().getAttribute("data-attach-target");
        if (size === "wide") {
          await drag(page, await center(page, IMAGE), await center(page, ".report-comment"));
          check(engine, size, "image onto a comment in the side list", `${id} 1.png`, `${attaches(logs).at(-1)?.split(" ")[2]} ${JSON.parse(attaches(logs).at(-1)?.split(" ").slice(3).join(" ") ?? "{}").media}`);
        }
        await drag(page, await center(page, IMAGE), await center(page, "mark.report-mark"));
        check(engine, size, "image onto a comment's mark", `${id}`, attaches(logs).at(-1)?.split(" ")[2]);
        const before = attaches(logs).length;
        await drag(page, await center(page, IMAGE), await gapPoint(page));
        check(engine, size, "image onto the margin between two parts: nothing", before, attaches(logs).length);
        const img = await center(page, IMAGE);
        await drag(page, img, { x: SIZES[size].width - 2, y: 2 });
        await page.mouse.move(SIZES[size].width + 60, -40, { steps: 4 });
        await page.mouse.up();
        await page.waitForTimeout(150);
        check(engine, size, "image let go outside the window: nothing", before, attaches(logs).length);
        await drag(page, img, await center(page, ".report-note"), { hold: true });
        await page.keyboard.press("Escape");
        await page.mouse.up();
        await page.waitForTimeout(150);
        check(engine, size, "Esc while dragging: nothing, no ghost", `${before},0`, `${attaches(logs).length},${await page.locator(".report-media-ghost").count()}`);
        // The box by a selection stays open when the image is pressed, and takes it
        await selectText(page, ".report-markdown p", { nth: 2 });
        await page.waitForSelector(".report-selection-box");
        const boxId = await page.locator(".report-selection-box").getAttribute("data-attach-target");
        await drag(page, await center(page, IMAGE), await center(page, ".report-selection-box"), { hold: true });
        check(engine, size, "image over the box: the box outlined", 1, await page.locator(".report-selection-box.report-drop-target").count());
        await shot(page, `${engine}-${size}-image-over-box`);
        await page.mouse.up();
        await page.waitForTimeout(200);
        check(engine, size, "image dropped in the box: attached to its comment, the box still open", `${boxId} 1`, `${attaches(logs).at(-1)?.split(" ")[2]} ${await page.locator(".report-selection-box").count()}`);
        check(engine, size, "the box's row", true, (await page.locator(".report-selection-box .report-attachment-name").allTextContents()).some((t) => t.startsWith("chart")));
        await shot(page, `${engine}-${size}-image-dropped-in-box`);
        await ctx.close();
      });
      // Onto a part of the report with no comment: the part outlined with its chip while over it, then a new comment on
      // it, opened in the box by it with the caret in its field and the media's row, no Copy; each kind of part gives the
      // quote and lines selecting the whole part would (R7), as the agent gets them
      await step(engine, size, async () => {
        const { ctx, page, logs, sent } = await open(browser, "view=report&mockReport=images", size);
        const parts = [
          { name: "a paragraph", sel: ".report-markdown p", text: "The scan time", quote: "The scan time by week, as a chart:", lines: "3-3", heading: "# Images in a report" },
          { name: "a heading", sel: ".report-markdown h2", text: "included", quote: "What couldn't be included", lines: "11-11", heading: "## What couldn't be included" },
          { name: "a list item with a nested list", sel: ".report-markdown h2:last-of-type ~ ul > li", text: "Outer item", quote: "Outer item", lines: "24-24", heading: "## Parts" },
          { name: "a nested list item", sel: ".report-markdown li li", text: "Inner item", quote: "Inner item", lines: "25-25", heading: "## Parts" },
          { name: "a table cell", sel: ".report-markdown td:last-child", text: "2.4 s", quote: "2.4 s", lines: "29-29", heading: "## Parts" },
          { name: "a quote's paragraph", sel: ".report-markdown blockquote", text: "quoted", quote: "A quoted line.", lines: "31-31", heading: "## Parts" },
          { name: "a code block", sel: ".report-markdown pre", text: "scan --all", quote: "scan --all", lines: "34-34", heading: "## Parts" },
          { name: "an image's own line", sel: IMAGE, quote: "[scan time by week]", lines: "5-5", heading: "# Images in a report" },
        ];
        for (const [i, p] of parts.entries()) {
          // The image and a part far down aren't in view together: the drag starts on the image, the part is scrolled
          // into view while it is held (as a wheel would), then the pointer goes to it
          const from = await center(page, IMAGE);
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(from.x + 6, from.y + 6, { steps: 3 });
          await page.$eval(p.sel, (e) => e.scrollIntoView({ block: "center" }));
          await page.waitForTimeout(100);
          const to = p.text ? await textPoint(page, p.sel, p.text) : await center(page, p.sel);
          await page.mouse.move(to.x, to.y, { steps: 12 });
          await page.waitForTimeout(150);
          const over = await page.evaluate(() => {
            const o = document.querySelector(".report-new-comment-target");
            return o ? o.textContent.replace(/​/g, "") : "";
          });
          check(engine, size, `over ${p.name}: outlined with the chip`, "ここに落とすと、新しいコメントを作って添付します", over);
          if (i === 0 || p.name === "a code block") await shot(page, `${engine}-${size}-new-comment-over-${p.name.replace(/\W+/g, "-")}`);
          await page.mouse.up();
          await page.waitForTimeout(250);
          const box = await page.evaluate(() => {
            const b = document.querySelector(".report-selection-box");
            return {
              open: !!b,
              caret: document.activeElement?.classList.contains("report-selection-box-field") ?? false,
              row: [...(b?.querySelectorAll(".report-attachment-name") ?? [])].map((e) => e.textContent).join(","),
              copy: document.querySelectorAll(".report-copy").length,
              outline: document.querySelectorAll(".report-new-comment-target").length,
            };
          });
          check(engine, size, `dropped on ${p.name}: box open, caret in it, the row, no Copy, no outline`, "true true true 0 0", `${box.open} ${box.caret} ${/^chart( \(\d+\))?\.png$/.test(box.row)} ${box.copy} ${box.outline}`);
          if (i === 0 || p.name === "a code block") await shot(page, `${engine}-${size}-new-comment-box-${p.name.replace(/\W+/g, "-")}`);
          await page.keyboard.press("Escape");
          await page.waitForTimeout(150);
        }
        check(engine, size, "each new comment kept after Esc with nothing written", parts.length, await page.locator(".report-comment").count());
        await page.locator(".report-compose .report-primary").last().click();
        await page.waitForTimeout(200);
        const result = await sent.at(-1);
        for (const p of parts) {
          const c = result?.comments?.find((c) => c.quote === p.quote);
          check(engine, size, `the agent gets ${p.name}`, `${p.lines} ${p.heading} true`, c ? `${c.startLine}-${c.endLine} ${c.heading} ${/^chart( \(\d+\))?\.png$/.test(c.attachments?.map((a) => a.name).join(",") ?? "")}` : "(no such comment)");
        }
        check(engine, size, "no attach logged anywhere but the new comments", parts.length, attaches(logs).length);
        await ctx.close();
      });
      // A paragraph with a few words already commented on: a drop elsewhere in it makes a comment on the whole
      // paragraph, both marks show, and a click on each opens its own comment
      await step(engine, size, async () => {
        const { ctx, page } = await open(browser, "view=report&mockReport=images", size);
        await selectText(page, ".report-markdown p", { nth: 0, chars: [4, 13] });
        await page.waitForSelector(".report-selection-box textarea");
        await page.keyboard.type("words");
        await page.keyboard.press("Enter");
        await page.waitForTimeout(200);
        await drag(page, await center(page, IMAGE), await textPoint(page, ".report-markdown p", "as a chart"));
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
        const marks = await page.evaluate(() =>
          [...document.querySelectorAll(".report-markdown p:first-of-type mark.report-mark")].map((m) => m.textContent),
        );
        check(engine, size, "a paragraph with words commented on: both marks", true, marks.includes("scan time") && marks.some((m) => m.includes("as a chart")));
        // The words' comment is the one whose mark holds only "scan time"
        const words = await page.evaluate(
          () => [...document.querySelectorAll("mark.report-mark")].find((m) => m.textContent === "scan time" && !m.querySelector("mark"))?.dataset.comment,
        );
        const clicked = async (text) => {
          const at = await textPoint(page, ".report-markdown p", text);
          await page.mouse.click(at.x, at.y);
          await page.waitForTimeout(150);
          return page.evaluate(() => document.querySelector("mark.report-mark.active")?.dataset.comment);
        };
        const onWords = await clicked("scan time");
        const onRest = await clicked("as a chart");
        check(engine, size, "click on the words opens their comment, elsewhere the paragraph's", "2 true true", `${await page.locator(".report-comment").count()} ${onWords === words} ${!!onRest && onRest !== words}`);
        await shot(page, `${engine}-${size}-new-comment-over-words`);
        await ctx.close();
      });
      // A click on a linked image still opens its link; a drag from it doesn't
      await step(engine, size, async () => {
        const { ctx, page, logs } = await open(browser, "view=report&mockReport=images", size);
        const linked = await center(page, ".report-markdown a .report-image");
        await page.mouse.click(linked.x, linked.y);
        await page.waitForTimeout(150);
        check(engine, size, "click on a linked image opens it", true, logs.some((l) => l === "[mock] open https://example.com/chart"));
        const opened = logs.filter((l) => l.startsWith("[mock] open")).length;
        await drag(page, linked, await center(page, ".report-note"));
        check(engine, size, "drag from a linked image: attached, not opened", `1 ${opened}`, `${attaches(logs).length} ${logs.filter((l) => l.startsWith("[mock] open")).length}`);
        // A selection from the text above an image to the text under it is the engine's own, as before
        const a = await page.locator(".report-markdown p").first().boundingBox();
        const b = await page.locator(".report-markdown p").nth(2).boundingBox();
        await page.mouse.move(a.x + 2, a.y + a.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 12 });
        await page.mouse.up();
        await page.waitForTimeout(200);
        const selected = await page.evaluate(() => getSelection()?.toString() ?? "");
        check(engine, size, "selection across an image: selected, box open, no drag", "true 1 0", `${selected.includes("bird") || (await page.locator(".report-selection-box").count()) > 0} ${await page.locator(".report-selection-box").count()} ${await page.locator(".report-media-ghost").count()}`);
        await ctx.close();
      });
      // Players: dragged by their tab; a press and move on the player itself (a seek) starts nothing
      await step(engine, size, async () => {
        const { ctx, page, logs } = await open(browser, "view=report&mockReport=media", size);
        const note = await center(page, ".report-note");
        const audioTab = '.report-player[data-media="2.wav"] .report-media-handle';
        await page.hover(audioTab);
        await shot(page, `${engine}-${size}-audio-tab-hovered`);
        await drag(page, await center(page, audioTab), note, { hold: true });
        await shot(page, `${engine}-${size}-audio-over-note`);
        check(engine, size, "audio's ghost is its name", "voice.wav", await page.locator(".report-media-ghost").textContent());
        await page.mouse.up();
        await page.waitForTimeout(200);
        check(engine, size, "audio's tab onto the note", '{"media":"2.wav","alt":"voice sample"}', attaches(logs).at(-1)?.split(" ").slice(3).join(" "));
        const video = (await page.locator('[data-media="1.mov"] .report-media-handle').count()) ? '[data-media="1.mov"] .report-media-handle' : '[data-media="1.mov"] .report-media-grip';
        await drag(page, await center(page, video), note);
        check(engine, size, `video (${video.includes("grip") ? "shown as alt text, its grip" : "its tab"}) onto the note`, '{"media":"1.mov","alt":"screen recording"}', attaches(logs).at(-1)?.split(" ").slice(3).join(" "));
        check(engine, size, "rows of the audio and the video", "voice.wav,recording.mov", (await page.locator(".report-attachment-name").allTextContents()).join(","));
        await shot(page, `${engine}-${size}-players-dropped-on-note`);
        const before = attaches(logs).length;
        const player = await page.locator(".report-audio").first().boundingBox();
        await page.mouse.move(player.x + 60, player.y + player.height / 2);
        await page.mouse.down();
        await page.mouse.move(player.x + 160, player.y + player.height / 2, { steps: 8 });
        check(engine, size, "press and move on the audio player: no drag", "0 false", `${await page.locator(".report-media-ghost").count()} ${await page.evaluate(() => document.body.classList.contains("report-media-dragging"))}`);
        await page.mouse.move(note.x, note.y, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(150);
        check(engine, size, "…and let go on the note: nothing attached", before, attaches(logs).length);
        await ctx.close();
      });
      // An image shows the grip in its corner while the pointer is on it, and the pointer still reaches the image under
      // it; the how-to line says media can be dragged when the report has some, and not when it has none
      await step(engine, size, async () => {
        const { ctx, page } = await open(browser, "view=report&mockReport=images", size);
        await page.hover(IMAGE);
        await page.waitForTimeout(100);
        const grip = await page.evaluate(() => {
          const g = document.querySelector(".report-media-hover-grip");
          const img = document.querySelector(".report-markdown p > .report-image").getBoundingClientRect();
          const r = g.getBoundingClientRect();
          const under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return {
            shown: !g.hidden && r.width > 0,
            inCorner: Math.abs(r.left - img.left - 6) <= 1 && Math.abs(r.top - img.top - 6) <= 1,
            under: under?.classList.contains("report-image") ? "image" : under?.className,
          };
        });
        check(engine, size, "image hovered: the grip in its corner, the image under it", "true true image", `${grip.shown} ${grip.inCorner} ${grip.under}`);
        await shot(page, `${engine}-${size}-image-hovered`);
        await page.hover(".report-markdown h1");
        check(engine, size, "pointer off the image: no grip", true, await page.$eval(".report-media-hover-grip", (g) => g.hidden));
        const hint = await page.locator(".report-select-hint:visible .report-select-hint-more").allTextContents();
        // Phrase puts zero-width spaces where a line may break
        check(engine, size, "how-to line with media: the drag sentence", "報告の画像・音声・動画は、コメントやひとことへドラッグすると添付できます。", hint.join("").replace(/\u200b/g, ""));
        if (size === "narrow") await page.locator(".report-compose").scrollIntoViewIfNeeded();
        await shot(page, `${engine}-${size}-hint-with-media`);
        await ctx.close();
        const plain = await open(browser, "view=report&mockReport=sample", size);
        check(engine, size, "how-to line without media: no drag sentence", 0, await plain.page.locator(".report-select-hint-more").count());
        await plain.ctx.close();
      });
      // Withdrawn: nothing starts
      await step(engine, size, async () => {
        const { ctx, page, logs } = await open(browser, "view=report&mockReport=images-withdrawn", size);
        await page.hover(IMAGE);
        check(engine, size, "withdrawn: no grip on the image", true, await page.$eval(".report-media-hover-grip", (g) => g.hidden));
        const note = await page.locator(".report-note, .report-compose").first().boundingBox();
        await drag(page, await center(page, IMAGE), { x: note.x + 20, y: note.y + 10 }, { hold: true });
        check(engine, size, "withdrawn: no ghost", 0, await page.locator(".report-media-ghost").count());
        await page.mouse.up();
        check(engine, size, "withdrawn: nothing attached", 0, attaches(logs).length);
        await ctx.close();
      });
    }
    // The page scrolls at its edges while dragging, not while over a target: narrow, the band at the bottom is the edge
    await step(engine, "narrow", async () => {
      const { ctx, page } = await open(browser, "view=report&mockReport=images", "narrow");
      const cols = ".report-columns";
      const band = await page.locator(".report-compose").boundingBox();
      const top0 = await page.$eval(cols, (e) => e.scrollTop);
      await drag(page, await center(page, IMAGE), { x: 300, y: band.y - 8 }, { hold: true });
      await page.waitForTimeout(600);
      const top1 = await page.$eval(cols, (e) => e.scrollTop);
      check(engine, "narrow", "held just above the band: the page scrolls down", true, top1 > top0);
      const note = await center(page, ".report-note");
      await page.mouse.move(note.x, note.y, { steps: 4 });
      await page.waitForTimeout(100);
      const top2 = await page.$eval(cols, (e) => e.scrollTop);
      await page.waitForTimeout(500);
      const top3 = await page.$eval(cols, (e) => e.scrollTop);
      check(engine, "narrow", "over the note in the band: the page holds still, the note stays the target", "0 1", `${top3 - top2} ${await page.locator(".report-note.report-drop-target").count()}`);
      await page.mouse.up();
      await ctx.close();
    });
    await step(engine, "wide 420 high", async () => {
      const ctx = await browser.newContext({ viewport: { width: 960, height: 420 }, locale: "ja-JP" });
      const page = await ctx.newPage();
      await routeMock(page, ORIGIN, DIST);
      await page.goto(`${ORIGIN}${mockPath("view=report&mockReport=images")}`);
      await page.waitForSelector(".report-markdown");
      const body = await page.locator(".report-body").boundingBox();
      const top0 = await page.$eval(".report-body", (e) => e.scrollTop);
      await drag(page, await center(page, IMAGE), { x: body.x + 200, y: body.y + body.height - 6 }, { hold: true });
      await page.waitForTimeout(600);
      const top1 = await page.$eval(".report-body", (e) => e.scrollTop);
      check(engine, "wide 420 high", "held at the report's bottom: it scrolls down", true, top1 > top0);
      await page.mouse.up();
      await ctx.close();
    });
  } finally {
    await browser.close();
  }
}
console.log(["| engine | size | check | expected | found | |", "|---|---|---|---|---|---|", ...rows].join("\n"));
process.exit(failed ? 1 : 0);
