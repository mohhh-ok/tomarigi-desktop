// Checks dragging a media of the report onto a comment or the note (docs/design/reports.md "Dragging the report's
// media (R15)") in the mock, in Chromium and WebKit, wide and narrow: each target attaches it (the mock's row shows and
// `[mock] attach` is logged), the report's text and outside the window attach nothing, the target is outlined only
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
  page.on("console", (m) => logs.push(m.text()));
  await routeMock(page, ORIGIN, DIST);
  await page.goto(`${ORIGIN}${mockPath(query)}`);
  await page.waitForSelector(".report-markdown");
  await page.waitForTimeout(300);
  return { ctx, page, logs };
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

const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined);
const IMAGE = '.report-markdown [data-media="1.png"] > .report-image';
const IMAGE_TAB = '.report-markdown [data-media="1.png"] > .report-media-handle';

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
        const h1 = await center(page, ".report-markdown h1");
        await page.mouse.move(h1.x, h1.y, { steps: 6 });
        check(engine, size, "image over the report's text: nothing outlined", 0, await page.locator(".report-drop-target").count());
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
        // The same from the image's tab
        if (size === "wide") {
          await drag(page, await center(page, IMAGE_TAB), await center(page, ".report-comment"));
          check(engine, size, "image's tab onto a comment in the side list", `${id} 1.png`, `${attaches(logs).at(-1)?.split(" ")[2]} ${JSON.parse(attaches(logs).at(-1)?.split(" ").slice(3).join(" ") ?? "{}").media}`);
        }
        await drag(page, await center(page, IMAGE_TAB), await center(page, "mark.report-mark"));
        check(engine, size, "image's tab onto a comment's mark", `${id}`, attaches(logs).at(-1)?.split(" ")[2]);
        await drag(page, await center(page, IMAGE_TAB), { x: 1, y: 1 }, { hold: true });
        check(engine, size, "image's tab: the ghost is the picture", 1, await page.locator(".report-media-ghost img").count());
        await page.keyboard.press("Escape");
        await page.mouse.up();
        const before = attaches(logs).length;
        await drag(page, await center(page, IMAGE), await center(page, ".report-markdown h1"));
        check(engine, size, "image onto the report's text: nothing", before, attaches(logs).length);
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
        await drag(page, await center(page, IMAGE_TAB), await center(page, ".report-selection-box"));
        check(engine, size, "image's tab dropped in the box: attached to its comment, the box still open", `${boxId} 1`, `${attaches(logs).at(-1)?.split(" ")[2]} ${await page.locator(".report-selection-box").count()}`);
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
        // Its tab: a click opens nothing; a drag attaches it. The tab of the image in a line too
        const linkedTab = await center(page, ".report-markdown a .report-media-handle");
        await page.mouse.click(linkedTab.x, linkedTab.y);
        await page.waitForTimeout(150);
        check(engine, size, "click on a linked image's tab: nothing opened", opened, logs.filter((l) => l.startsWith("[mock] open")).length);
        await drag(page, linkedTab, await center(page, ".report-note"));
        check(engine, size, "linked image's tab onto the note", '{"media":"1.png","alt":"chart, linked"}', attaches(logs).at(-1)?.split(" ").slice(3).join(" "));
        await drag(page, await center(page, '[data-media="2.svg"] > .report-media-handle'), await center(page, ".report-note"));
        check(engine, size, "tab of the image in a line onto the note", '{"media":"2.svg","alt":"outline"}', attaches(logs).at(-1)?.split(" ").slice(3).join(" "));
        check(engine, size, "still not opened", opened, logs.filter((l) => l.startsWith("[mock] open")).length);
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
        const audioTab = '[data-media="2.wav"] > .report-media-handle';
        await page.hover(audioTab);
        await shot(page, `${engine}-${size}-audio-tab-hovered`);
        await drag(page, await center(page, audioTab), note, { hold: true });
        await shot(page, `${engine}-${size}-audio-over-note`);
        check(engine, size, "audio's ghost is its name", "voice.wav", await page.locator(".report-media-ghost").textContent());
        await page.mouse.up();
        await page.waitForTimeout(200);
        check(engine, size, "audio's tab onto the note", '{"media":"2.wav","alt":"voice sample"}', attaches(logs).at(-1)?.split(" ").slice(3).join(" "));
        const video = '[data-media="1.mov"] > .report-media-handle';
        await drag(page, await center(page, video), note);
        check(engine, size, "video's tab onto the note", '{"media":"1.mov","alt":"screen recording"}', attaches(logs).at(-1)?.split(" ").slice(3).join(" "));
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
        // A video the window can't play turns into its alt text, its tab and name kept (the error the player would fire)
        await page.$eval('[data-media="1.mov"] video', (v) => v.dispatchEvent(new Event("error")));
        await page.waitForTimeout(100);
        const altTab = '.report-media-alt[data-media="1.mov"] > .report-media-handle';
        check(engine, size, "video not playable: alt text with its tab named", "1 recording.mov", `${await page.locator(altTab).count()} ${await page.$eval(`${altTab} .report-media-handle-name`, (n) => n.dataset.name)}`);
        await shot(page, `${engine}-${size}-alt-text-tab`);
        await drag(page, await center(page, altTab), note);
        check(engine, size, "alt text's tab onto the note", '{"media":"1.mov","alt":"screen recording"}', attaches(logs).at(-1)?.split(" ").slice(3).join(" "));
        await ctx.close();
      });
      // Every media with a copy has one tab, always shown, and none without a copy; the image's tab sits on its top-left
      // corner; one in a line keeps the line's height; the how-to line says media can be dragged when the report has
      // some, and not when it has none
      await step(engine, size, async () => {
        const { ctx, page } = await open(browser, "view=report&mockReport=images", size);
        const tabs = await page.evaluate(() => {
          const media = [...document.querySelectorAll(".report-markdown [data-media]")];
          return {
            media: media.length,
            oneEach: media.every((m) => m.querySelectorAll(":scope > .report-media-handle").length === 1),
            shown: media.every((m) => m.querySelector(".report-media-handle").getBoundingClientRect().width > 0),
            handles: document.querySelectorAll(".report-markdown .report-media-handle").length,
          };
        });
        check(engine, size, "a tab on each media with a copy (3 images, the linked one), shown, none elsewhere", "4 true true 4", `${tabs.media} ${tabs.oneEach} ${tabs.shown} ${tabs.handles}`);
        // Each image on a line of its own, a linked one included: the tab on its top-left corner, no gap. (A link's
        // underline reaching the name isn't in the computed style; seen on the shots)
        const corner = await page.evaluate(() =>
          [...document.querySelectorAll(".report-markdown .report-media-block")]
            .map((w) => {
              const t = w.querySelector(":scope > .report-media-handle").getBoundingClientRect();
              const img = w.querySelector(":scope > .report-image").getBoundingClientRect();
              return `${Math.round(t.left - img.left)} ${Math.round(img.top - t.bottom)}`;
            })
            .join(", "),
        );
        check(engine, size, "images' tabs on their top-left corner (left, gap)", "0 0, 0 0", corner);
        // The paragraph with the small image: the same height with its tab as with the tab flattened to no height (its
        // width kept, so the lines wrap the same), and the image as high in its line as without the tab
        const heights = await page.evaluate(() => {
          const wrap = document.querySelector('[data-media="3.svg"]');
          const p = wrap.closest("p");
          const tab = wrap.querySelector(".report-media-handle");
          const img = wrap.querySelector("img");
          const measure = () => `${p.getBoundingClientRect().height} ${img.getBoundingClientRect().top - p.getBoundingClientRect().top}`;
          const withTab = measure();
          const before = tab.style.cssText;
          tab.style.cssText += ";height:0;padding-top:0;padding-bottom:0;border-top-width:0;border-bottom-width:0;overflow:hidden";
          const flat = measure();
          tab.style.cssText = before;
          return { withTab, flat };
        });
        check(engine, size, "small image in a line: paragraph height and image top, with the tab / flattened", heights.flat, heights.withTab);
        // A selection across the image in a line quotes the text around it, not the tab's name
        const p3 = page.locator('.report-markdown p:has([data-media="3.svg"])');
        await p3.scrollIntoViewIfNeeded();
        const box3 = await p3.boundingBox();
        // The selection as the window takes it when the button is let go (the box by it takes the focus after)
        await page.evaluate(() => document.addEventListener("mouseup", () => (window.__quoted = getSelection()?.toString() ?? ""), { once: true }));
        await page.mouse.move(box3.x + 2, box3.y + 8);
        await page.mouse.down();
        await page.mouse.move(box3.x + box3.width - 4, box3.y + box3.height - 6, { steps: 10 });
        await page.mouse.up();
        await page.waitForTimeout(200);
        const quoted = await page.evaluate(() => window.__quoted ?? "");
        check(engine, size, "selection across the image in a line: no tab name in it", "true false", `${quoted.includes("in the middle of")} ${quoted.includes("status-dot")}`);
        await page.keyboard.press("Escape");
        await page.mouse.click(5, 5);
        await shot(page, `${engine}-${size}-image-tabs`);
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
        check(engine, size, "withdrawn: the tabs stay", 4, await page.locator(".report-markdown .report-media-handle").count());
        const note = await page.locator(".report-note, .report-compose").first().boundingBox();
        await drag(page, await center(page, IMAGE_TAB), { x: note.x + 20, y: note.y + 10 }, { hold: true });
        check(engine, size, "withdrawn: no ghost from the tab", 0, await page.locator(".report-media-ghost").count());
        await page.mouse.up();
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
