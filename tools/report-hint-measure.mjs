// Measures the how-to line shown while a report has no comment (docs/design/reports.md "Dragging the report's media
// (R15)", the how-to line), in every locale: in a narrow window the line sits in the band stuck to the bottom, so its
// lines and the band's height decide how much of the report is left in view. For each locale and width: the lines of
// the first sentence and of the media sentence (the line of its own), the band's height and its share of the window,
// and whether anything runs out sideways. Headless WebKit by default, from a dev-flavoured `vite build`:
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-hint-measure.mjs
// Env: ENGINE (default webkit), WIDTHS (default 420,600), HEIGHT (default 720), MAX_SHARE (default 0.6: the band's cap),
// LOCALES (default every folder in public/_locales), MOCK (the mock report, default images; buttons has a button and an
// image, so both added lines show). Exits 1 when a band passes MAX_SHARE or text runs out sideways
import { readdirSync } from "node:fs";
import { launch, mockPath, mockSite, routeMock } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-hint-measure", { dev: true });
const WIDTHS = (process.env.WIDTHS ?? "420,600").split(",").map(Number);
const HEIGHT = Number(process.env.HEIGHT ?? 720);
const MAX_SHARE = Number(process.env.MAX_SHARE ?? 0.6);
const LOCALES = process.env.LOCALES?.split(",") ?? readdirSync(new URL("../public/_locales", import.meta.url));

const rows = [];
let failed = 0;
const browser = await launch(process.env.ENGINE ?? "webkit");
try {
  for (const locale of LOCALES) {
    const lang = locale.replace("_", "-");
    for (const width of WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width, height: HEIGHT }, locale: lang });
      const page = await ctx.newPage();
      await routeMock(page, ORIGIN, DIST);
      await page.goto(`${ORIGIN}${mockPath(`view=report&mockReport=${process.env.MOCK ?? "images"}`)}`);
      await page.waitForSelector(".report-markdown");
      await page.waitForTimeout(200);
      const m = await page.evaluate(() => {
        const visible = [...document.querySelectorAll(".report-select-hint")].find((e) => e.getBoundingClientRect().height > 0);
        // The lines a range's text is laid on: its client rects' distinct tops
        const lines = (range) =>
          range ? new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size : 0;
        const text = visible?.querySelector(":scope > span");
        const more = visible?.querySelector(".report-select-hint-more");
        // The first sentence: the text before the media sentences' own line (a Phrase may be bare text, not an element)
        const first = text && document.createRange();
        if (first) {
          first.selectNodeContents(text);
          if (more) first.setEndBefore(more);
        }
        const moreRange = more && document.createRange();
        moreRange?.selectNodeContents(more);
        const band = visible?.classList.contains("report-select-hint-band") ? document.querySelector(".report-compose") : null;
        const out = [...(visible?.querySelectorAll("*") ?? [])].some((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0);
        return {
          where: band ? "band" : "list",
          first: lines(first),
          more: lines(moreRange),
          band: band ? Math.round(band.getBoundingClientRect().height) : 0,
          out,
        };
      });
      const share = m.band / HEIGHT;
      const ok = share <= MAX_SHARE && !m.out;
      if (!ok) failed++;
      rows.push(`| ${locale} | ${width} | ${m.where} | ${m.first} | ${m.more} | ${m.band} | ${Math.round(share * 100)}% | ${m.out} | ${ok ? "OK" : "NG"} |`);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
console.log(["| locale | width | where | lines (first sentence) | lines (media sentences) | band px | share | runs out | |", "|---|---|---|---|---|---|---|---|---|", ...rows].join("\n"));
process.exit(failed ? 1 : 0);
