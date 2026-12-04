// Shoots the Garden with a bird that has a bubble put under the concierge's bubble (issue #43; docs/design/layout.md
// "A bubble keeps off other bubbles' tails and the birds they point at"), and again after the concierge is dragged a
// little, which brings it and its bubble in front of the other birds. Prints, for each shot, how much of the bird's
// icon, name and tail the concierge's bubble covers. Runs the mock from a `vite build` output, no dev server or port.
//   DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/shots \
//     node tools/bubble-cover-shot.mjs
// (setup and the build: tools/README.md "Playwright"). Env: NAME (file name prefix, default bubble-cover), UNDER (the
// bird put under the bubble, default mock/asking/review), QUERY (default preset=asking&concierge=), DRAG_X (how far
// the concierge is dragged across, default -6; +6 brings it so close that its bubble can't move clear). Writes
// <OUT>/<NAME>-placed.png and <OUT>/<NAME>-dragged.png
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, mockPath, mockSite, routeMock, saveGardenPositions } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("bubble-cover");
const OUT = process.env.OUT ?? "/tmp/tomarigi-desktop/shots";
const NAME = process.env.NAME ?? "bubble-cover";
const UNDER = process.env.UNDER ?? "mock/asking/review";
const QUERY = process.env.QUERY ?? "preset=asking&concierge=";
const DRAG_X = Number(process.env.DRAG_X ?? -6);
const CONCIERGE = "concierge";
const conciergeBubble = `.garden-bubble-anchor[data-session-id="${CONCIERGE}"] .speech-bubble-below`;
const underBubble = `.garden-bubble-anchor[data-session-id="${UNDER}"] .speech-bubble-below`;
const node = (id) => `.garden-node[data-session-id="${id}"]`;

const rectOf = (page, selector) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }, selector);

const area = (a, b) => {
  if (!a || !b) return 0;
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? Math.round(w * h) : 0;
};

// The bird's icon, name and its bubble's tail (the 7px above a bubble below, 10px wide at the icon's center) against
// the concierge's bubble
async function check(page, shot) {
  const cover = await rectOf(page, conciergeBubble);
  const glyph = await rectOf(page, `${node(UNDER)} .garden-glyph`);
  const name = await rectOf(page, `${node(UNDER)} .garden-name`);
  const bubble = await rectOf(page, underBubble);
  const above = await page.evaluate((s) => document.querySelector(s)?.closest(".garden-bubble-anchor")?.classList.contains("above"), underBubble);
  const cx = glyph && (glyph.left + glyph.right) / 2;
  const tail = bubble && glyph && (above
    ? { left: cx - 20, right: cx + 20, top: bubble.bottom, bottom: glyph.top + glyph.height / 2 }
    : { left: cx - 5, right: cx + 5, top: bubble.top - 7, bottom: bubble.top });
  console.log(`${shot}: concierge bubble covers icon ${area(cover, glyph)}px², name ${area(cover, name)}px², tail ${area(cover, tail)}px² (bird's bubble ${above ? "above" : "below"})`);
}

const browser = await launch();
try {
  mkdirSync(OUT, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 760, height: 560 }, locale: "en-US" });
  const page = await ctx.newPage();
  await routeMock(page, ORIGIN, DIST);
  const url = `${ORIGIN}${mockPath(QUERY)}`;
  await page.goto(url);
  await page.waitForSelector(conciergeBubble, { timeout: 15000 });
  await page.waitForTimeout(1500);
  // Put the bird's icon at the concierge's bubble's center, both as the user dropped them (tools/bubble-hit.mjs)
  const garden = await rectOf(page, ".garden");
  const under = await rectOf(page, node(UNDER));
  const glyph = await rectOf(page, `${node(UNDER)} .garden-glyph`);
  const conciergeNode = await rectOf(page, node(CONCIERGE));
  const bubble = await rectOf(page, conciergeBubble);
  const conciergeTop = 4;
  const shiftY = bubble.top + bubble.height / 2 - conciergeNode.top;
  const glyphFromTop = glyph.top + glyph.height / 2 - under.top;
  const underTop = (((conciergeTop / 100) * garden.height + shiftY - glyphFromTop) / garden.height) * 100;
  await saveGardenPositions(page, ORIGIN, {
    [CONCIERGE]: { x: 30, y: conciergeTop, byUser: true },
    [UNDER]: { x: 34, y: underTop, byUser: true },
  });
  await page.goto(url);
  await page.waitForSelector(conciergeBubble, { timeout: 15000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(OUT, `${NAME}-placed.png`) });
  const inks = await page.evaluate(() =>
    [...document.querySelectorAll(".garden-bubble-anchor[data-session-id]")].map(
      (a) => `${a.dataset.sessionId} name-top ${a.style.getPropertyValue("--bubble-name-top")} ink ${a.style.getPropertyValue("--bubble-name-ink")}`,
    ),
  );
  console.log(`names: ${inks.join(", ")}`);
  await check(page, "placed");

  // Drag the concierge DRAG_X px across and 3px down and drop it: it and its bubble come in front of every other bird
  const g = await rectOf(page, `${node(CONCIERGE)} .garden-glyph`);
  const [x, y] = [(g.left + g.right) / 2, (g.top + g.bottom) / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + DRAG_X, y + 3, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(OUT, `${NAME}-dragged.png`) });
  await check(page, "dragged");
  console.log(join(OUT, `${NAME}-placed.png`));
  console.log(join(OUT, `${NAME}-dragged.png`));
  await ctx.close();
} finally {
  await browser.close();
}
