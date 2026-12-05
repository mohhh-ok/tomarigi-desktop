// Checks an image or a video of the report shown enlarged over the window (docs/design/reports.md "Enlarging a media
// (R18)") in the mock `mockReport=lightbox`, in Chromium and WebKit, wide and at the window's least size: the button on
// each image and video and none elsewhere, a click on an image opening the view and on a linked one the link, fitting
// the window, own size and moving it, closing by Esc, the backdrop and the button, the arrows, a comment being written
// kept, the view's holder as the drag out needs it, and a video going on from where it was. Prints a table of expected
// and found. Headless, from a dev-flavoured `vite build` (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-lightbox-check.mjs
// The mock's video is a tone with no picture, so the video scenes put a short H.264 MP4 made with ffmpeg (on the PATH)
// in its place. Env: ENGINES (default chromium,webkit), SHOTS (a folder for shots). Exits 1 when any check fails
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, mockPath, mockSite, routeMock, selectText } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-lightbox", { dev: true });
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const SIZES = { wide: { width: 960, height: 720 }, least: { width: 420, height: 360 } };

const VIDEO_PATH = join(mkdtempSync(join(tmpdir(), "report-lightbox-")), "sample.mp4");
execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30", "-t", "8", "-pix_fmt", "yuv420p", "-c:v", "libx264", VIDEO_PATH]);
const VIDEO = readFileSync(VIDEO_PATH);

const rows = [];
let failed = 0;
const check = (engine, size, what, want, found) => {
  const ok = String(want) === String(found);
  if (!ok) failed++;
  rows.push(`| ${engine} | ${size} | ${what} | ${want} | ${found} | ${ok ? "OK" : "NG"} |`);
};

async function step(engine, size, scene) {
  try {
    await scene();
  } catch (e) {
    failed++;
    rows.push(`| ${engine} | ${size} | (scene stopped) | — | ${String(e.message).split("\n")[0]} at ${String(e.stack).match(/check\.mjs:(\d+)/)?.[1]} | NG |`);
  }
}

async function open(browser, size) {
  const ctx = await browser.newContext({ viewport: SIZES[size], locale: "ja-JP" });
  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => logs.push(m.text()));
  await routeMock(page, ORIGIN, DIST);
  await page.route(`${ORIGIN}/__tools/sample.mp4`, (route) => route.fulfill({ contentType: "video/mp4", body: VIDEO }));
  await page.goto(`${ORIGIN}${mockPath("view=report&mockReport=lightbox")}`);
  await page.waitForSelector(".report-markdown");
  await page.waitForTimeout(300);
  return { ctx, page, logs };
}

const CHART = '.report-markdown p > [data-media="1.png"]';
const SHOT = '.report-markdown [data-media="4.png"]';
const LINKED = ".report-markdown a [data-zoom]";
const VIDEO_WRAP = '.report-markdown [data-media="1.mov"]';
const shown = (page) => page.locator(".report-lightbox").count();
const position = (page) => page.locator(".report-lightbox-position").textContent();
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined);

async function clickOn(page, selector) {
  const el = page.locator(selector).first();
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForTimeout(250);
}

/** The view's media: its size, the area's, and whether it keeps the copy's proportions */
const viewMedia = (page) =>
  page.evaluate(() => {
    const m = document.querySelector(".report-lightbox-media");
    const el = document.querySelector(".report-lightbox-stage");
    const s = getComputedStyle(el);
    const b = el.getBoundingClientRect();
    // The area the media is laid out in: the stage less its padding
    const stage = {
      left: b.left + parseFloat(s.paddingLeft),
      right: b.right - parseFloat(s.paddingRight),
      top: b.top + parseFloat(s.paddingTop),
      bottom: b.bottom - parseFloat(s.paddingBottom),
    };
    stage.width = stage.right - stage.left;
    stage.height = stage.bottom - stage.top;
    const r = m.getBoundingClientRect();
    const [nw, nh] = m instanceof HTMLVideoElement ? [m.videoWidth, m.videoHeight] : [m.naturalWidth, m.naturalHeight];
    return {
      w: Math.round(r.width),
      h: Math.round(r.height),
      inside: r.left >= stage.left - 1 && r.right <= stage.right + 1 && r.top >= stage.top - 1 && r.bottom <= stage.bottom + 1,
      ratio: nw && nh ? Math.abs(r.width / r.height - nw / nh) < 0.02 : false,
      fills: Math.max(r.width / stage.width, r.height / stage.height) > 0.98,
    };
  });

for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    for (const size of Object.keys(SIZES)) {
      await step(engine, size, async () => {
        const { ctx, page, logs } = await open(browser, size);
        const counts = await page.evaluate(() => ({
          buttons: document.querySelectorAll(".report-markdown .report-media-enlarge").length,
          zoom: document.querySelectorAll(".report-markdown [data-zoom]").length,
          audio: document.querySelectorAll('.report-markdown [data-media-kind="audio"] .report-media-enlarge').length,
          alt: document.querySelectorAll(".report-markdown li .report-media-enlarge").length,
        }));
        check(engine, size, "a button on each image and video (4 images, 1 video), none on the audio or the alt text", "5 5 0 0", `${counts.buttons} ${counts.zoom} ${counts.audio} ${counts.alt}`);
        await shot(page, `${engine}-${size}-before`);

        // A click on an image not in a link enlarges it, fitted and keeping its proportions
        await clickOn(page, `${CHART} > .report-image`);
        check(engine, size, "click on an image: the view opens", 1, await shown(page));
        const chart = await viewMedia(page);
        check(engine, size, "the image fills the area, inside it, keeping its proportions", "true true true", `${chart.fills} ${chart.inside} ${chart.ratio}`);
        check(engine, size, "the view's holder: data-media*, draggable=false, outside the article", "1.png image scan time by week false false", await page.evaluate(() => {
          const v = document.querySelector(".report-lightbox");
          const img = v.querySelector("img");
          return `${v.dataset.media} ${v.dataset.mediaKind} ${v.dataset.alt} ${img.draggable} ${!!v.closest(".report-markdown")}`;
        }));
        check(engine, size, "the tab is a drag handle, the fitted image is not (R15)", "true false", await page.evaluate(() => {
          const v = document.querySelector(".report-lightbox");
          return `${v.querySelector(".report-lightbox-tab").hasAttribute("data-media-drag")} ${v.querySelector("img").hasAttribute("data-media-drag")}`;
        }));
        check(engine, size, "the next button lies beside the image, not on it", true, await page.evaluate(() => {
          const n = document.querySelector(".report-lightbox-next").getBoundingClientRect();
          const m = document.querySelector(".report-lightbox-media").getBoundingClientRect();
          return n.left >= m.right || n.right <= m.left || n.top >= m.bottom || n.bottom <= m.top;
        }));
        check(engine, size, "the position in the middle of the window (within 2 px)", true, await page.evaluate(() => {
          const r = document.querySelector(".report-lightbox-position").getBoundingClientRect();
          return Math.abs((r.left + r.right) / 2 - innerWidth / 2) <= 2;
        }));
        await shot(page, `${engine}-${size}-enlarged`);
        check(engine, size, "focus on the view itself; Tab goes to its buttons", "true true", await page.evaluate(() => `${document.activeElement?.classList.contains("report-lightbox")}`) + ` ${await (async () => {
          await page.keyboard.press("Tab");
          return page.evaluate(() => !!document.activeElement?.closest(".report-lightbox") && document.activeElement?.tagName === "BUTTON");
        })()}`);
        await shot(page, `${engine}-${size}-enlarged-tab`);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(150);
        check(engine, size, "Esc closes it", 0, await shown(page));

        // A linked image: a click opens the link, its button the view
        await clickOn(page, `${LINKED} > .report-image`);
        check(engine, size, "click on a linked image: the link opens, no view", "true 0", `${logs.some((l) => l.startsWith("[mock] open https://example.com/chart"))} ${await shown(page)}`);
        const opens = logs.filter((l) => l.startsWith("[mock] open")).length;
        await clickOn(page, `${LINKED} > .report-media-enlarge`);
        check(engine, size, "the linked image's button: the view, no link", `1 ${opens}`, `${await shown(page)} ${logs.filter((l) => l.startsWith("[mock] open")).length}`);
        await clickOn(page, ".report-lightbox-button[aria-label='閉じる']");
        check(engine, size, "the close button closes it", 0, await shown(page));

        // The screenshot larger than the window: own size, moved around, back to fitting
        await clickOn(page, `${SHOT} > .report-media-enlarge`);
        const fitted = await viewMedia(page);
        check(engine, size, "a large screenshot fits the area", "true true", `${fitted.inside} ${fitted.ratio}`);
        check(engine, size, "it has the own-size button", 1, await page.locator(".report-lightbox-button", { hasText: "原寸で表示" }).count());
        await clickOn(page, ".report-lightbox-media");
        const zoomed = await page.evaluate(() => {
          const s = document.querySelector(".report-lightbox-stage");
          return { w: Math.round(document.querySelector(".report-lightbox-media").getBoundingClientRect().width), left: s.scrollLeft, top: s.scrollTop };
        });
        check(engine, size, "a click shows it at its own size (2400 px), centred on the click", "2400 true", `${zoomed.w} ${zoomed.left > 0 && zoomed.top > 0}`);
        // Playwright starts headless Chromium with --hide-scrollbars, so only WebKit (the app's engine) shows them
        if (engine === "webkit") check(engine, size, "at its own size the scroll bars take room (shown, not overlay)", "true true", await page.$eval(".report-lightbox-stage", (s) => `${s.offsetWidth - s.clientWidth >= 8} ${s.offsetHeight - s.clientHeight >= 8}`));
        await shot(page, `${engine}-${size}-own-size`);
        const at = await page.locator(".report-lightbox-stage").boundingBox();
        const cx = at.x + at.width / 2;
        const cy = at.y + at.height / 2;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx - 60, cy - 40, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(150);
        const moved = await page.$eval(".report-lightbox-stage", (s) => `${s.scrollLeft} ${s.scrollTop}`);
        check(engine, size, "pressing and moving moves it", `${zoomed.left + 60} ${zoomed.top + 40}`, moved);
        check(engine, size, "the move kept it at its own size, the view open", "2400 1", `${Math.round((await page.locator(".report-lightbox-media").boundingBox()).width)} ${await shown(page)}`);
        await clickOn(page, ".report-lightbox-stage");
        check(engine, size, "a click without moving fits it again", "true", (await viewMedia(page)).inside);
        await clickOn(page, ".report-lightbox-button[aria-label='原寸で表示']");
        check(engine, size, "the button shows it at its own size too, from its top-left", "2400 0 0", `${Math.round((await page.locator(".report-lightbox-media").boundingBox()).width)} ${await page.$eval(".report-lightbox-stage", (s) => `${s.scrollLeft} ${s.scrollTop}`)}`);
        check(engine, size, "at its own size the ‹ › buttons lie beside the scrolled area, not on the image", true, await page.evaluate(() => {
          const s = document.querySelector(".report-lightbox-stage").getBoundingClientRect();
          return [...document.querySelectorAll(".report-lightbox-nav")].every((b) => {
            const r = b.getBoundingClientRect();
            return r.right <= s.left || r.left >= s.right;
          });
        }));
        await shot(page, `${engine}-${size}-own-size-button`);
        await clickOn(page, ".report-lightbox-button[aria-label='全体を表示']");
        check(engine, size, "and back", "true", (await viewMedia(page)).inside);

        // The backdrop: a press and a release both on it close; a press on the media let go there doesn't
        const media = await page.locator(".report-lightbox-media").boundingBox();
        const stage = await page.locator(".report-lightbox-stage").boundingBox();
        const backdrop = { x: stage.x + 6, y: stage.y + stage.height - 6 };
        await page.mouse.move(media.x + media.width / 2, media.y + media.height / 2);
        await page.mouse.down();
        await page.mouse.move(backdrop.x, backdrop.y, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(200);
        check(engine, size, "pressed on the image and let go on the backdrop: still open, nothing attached", "1 0", `${await shown(page)} ${logs.filter((l) => l.startsWith("[mock] attach")).length}`);
        await page.mouse.click(backdrop.x, backdrop.y);
        await page.waitForTimeout(200);
        check(engine, size, "a click on the backdrop closes it", 0, await shown(page));

        // The arrows go through the media and stop at the ends
        await clickOn(page, `${CHART} > .report-media-enlarge`);
        check(engine, size, "position of the first", "1 / 5", await position(page));
        check(engine, size, "no previous button on the first", "0 1", `${await page.locator(".report-lightbox-prev").count()} ${await page.locator(".report-lightbox-next").count()}`);
        await page.keyboard.press("ArrowLeft");
        check(engine, size, "← on the first stays", "1 / 5", await position(page));
        for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
        check(engine, size, "→ to the last and no further", "5 / 5", await position(page));
        check(engine, size, "the last is the video", 1, await page.locator(".report-lightbox video").count());
        await clickOn(page, ".report-lightbox-prev");
        check(engine, size, "the previous button", "4 / 5", await position(page));
        await page.keyboard.press("Escape");
        await page.waitForTimeout(150);

        // A comment being written stays as it was, the box open, the caret back in its field
        await selectText(page, ".report-markdown p", { nth: 0 });
        await page.waitForSelector(".report-selection-box textarea");
        await page.keyboard.type("half wri");
        await clickOn(page, `${CHART} > .report-media-enlarge`);
        check(engine, size, "the view opens over the box", "1 1", `${await shown(page)} ${await page.locator(".report-selection-box").count()}`);
        await shot(page, `${engine}-${size}-over-box`);
        await clickOn(page, ".report-lightbox-next");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
        check(engine, size, "closed: the box, its text and the caret as they were", "0 1 half wri true 8", await page.evaluate(
          () => {
            const t = document.querySelector(".report-selection-box textarea");
            return `${document.querySelectorAll(".report-lightbox").length} ${document.querySelectorAll(".report-selection-box").length} ${t?.value} ${document.activeElement === t} ${t?.selectionStart}`;
          },
        ));
        await page.keyboard.type("tten");
        check(engine, size, "typing goes on in the field", "half written", await page.$eval(".report-selection-box textarea", (t) => t.value));
        await ctx.close();
      });

      // A drag from the view's tab released inside the window attaches nothing (#47 takes it out of the window)
      await step(engine, size, async () => {
        const { ctx, page, logs } = await open(browser, size);
        await clickOn(page, `${CHART} > .report-media-enlarge`);
        const tab = await page.locator(".report-lightbox-tab").boundingBox();
        await page.mouse.move(tab.x + 10, tab.y + tab.height / 2);
        await page.mouse.down();
        await page.mouse.move(tab.x + 30, tab.y + 60, { steps: 6 });
        const ghost = await page.locator(".report-media-ghost").count();
        await page.mouse.move(SIZES[size].width / 2, SIZES[size].height - 20, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(200);
        check(engine, size, "a drag from the view's tab: the ghost follows, nothing attached, the view stays", "1 0 1", `${ghost} ${logs.filter((l) => l.startsWith("[mock] attach")).length} ${await shown(page)}`);
        // Taken out of the window by the tab, it goes out to the other app (#47); from the fitted image, nothing (R15)
        const out = async (from) => {
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
          await page.mouse.move(SIZES[size].width - 2, 2, { steps: 6 });
          await page.mouse.move(SIZES[size].width + 60, -40, { steps: 4 });
          const last = logs.filter((l) => l.startsWith("[mock] drag out")).at(-1);
          await page.mouse.up();
          await page.waitForTimeout(150);
          return last;
        };
        check(engine, size, "the view's tab taken out of the window: it goes out (#47)", "[mock] drag out 1.png", await out({ x: tab.x + 10, y: tab.y + tab.height / 2 }));
        const img = await page.locator(".report-lightbox-media").boundingBox();
        logs.length = 0;
        check(engine, size, "the fitted image pressed and taken out of the window: no drag (R15)", undefined, await out({ x: img.x + img.width / 2, y: img.y + img.height / 2 }));
        check(engine, size, "the view's tab says what the report's tab says", "true", await page.evaluate(
          () => document.querySelector(".report-lightbox-tab").getAttribute("title") === document.querySelector('.report-markdown p > [data-media="1.png"] > .report-media-handle').getAttribute("title"),
        ));
        await ctx.close();
      });

      // A video goes on from where it was, playing in one place only
      await step(engine, size, async () => {
        const { ctx, page } = await open(browser, size);
        await page.evaluate(async (origin) => {
          const blob = await (await fetch(`${origin}/__tools/sample.mp4`)).blob();
          const v = document.querySelector('.report-markdown [data-media="1.mov"] > video');
          v.src = URL.createObjectURL(blob);
          v.muted = true;
          await new Promise((r) => v.addEventListener("loadedmetadata", r, { once: true }));
          v.currentTime = 2;
          await v.play();
        }, ORIGIN);
        await page.waitForTimeout(400);
        await clickOn(page, `${VIDEO_WRAP} > .report-media-enlarge`);
        await page.waitForTimeout(800);
        const inView = await page.evaluate(() => {
          const r = document.querySelector('.report-markdown [data-media="1.mov"] > video');
          const v = document.querySelector(".report-lightbox video");
          return { reportPaused: r.paused, viewPlaying: !v.paused, viewTime: v.currentTime, muted: v.muted };
        });
        check(engine, size, "enlarged: the report's paused, the view's plays on from its time, muted as it was", "true true true true", `${inView.reportPaused} ${inView.viewPlaying} ${inView.viewTime >= 2.2} ${inView.muted}`);
        const media = await viewMedia(page);
        check(engine, size, "the video fills the area keeping its proportions", "true true true", `${media.fills} ${media.inside} ${media.ratio}`);
        await shot(page, `${engine}-${size}-video`);
        await page.waitForTimeout(600);
        const viewTime = await page.$eval(".report-lightbox video", (v) => v.currentTime);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
        const back = await page.evaluate(() => {
          const r = document.querySelector('.report-markdown [data-media="1.mov"] > video');
          return { playing: !r.paused, time: r.currentTime, views: document.querySelectorAll(".report-lightbox video").length };
        });
        check(engine, size, "closed: the report's plays on from the view's time, one player", "true true 0", `${back.playing} ${back.time >= viewTime} ${back.views}`);
        await ctx.close();
      });
    }
  } finally {
    await browser.close();
  }
}
console.log(["| engine | size | check | expected | found | |", "|---|---|---|---|---|---|", ...rows].join("\n"));
process.exit(failed ? 1 : 0);
