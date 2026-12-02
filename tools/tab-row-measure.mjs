// Measures the tab row of the mock in every locale at a window width, from a `vite build` output (docs/design/concierge.md
// "Concierge": the row must fit one row in the narrowest window, 260px, in every language). Headless, no dev server.
//
//   DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/tab-row-measure.mjs
//
// Env: WIDTHS (default 260,340), ENGINE (chromium | webkit), LOCALES (comma list of public/_locales names; default all).
// Prints per locale and width: the row's content width and the room left in the window, each tab's width and height,
// and NG when a tab breaks onto two lines or the row overflows the window
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { launch, mockPath, routeMock } from "./mock-browser.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const DIST = process.env.DIST;
if (!DIST) throw new Error("DIST (a vite build output) is required");
const WIDTHS = (process.env.WIDTHS ?? "260,340").split(",").map(Number);
const LOCALES = process.env.LOCALES?.split(",") ?? readdirSync(join(ROOT, "public/_locales"));
const ORIGIN = "http://tomarigi.tab-row";

const browser = await launch();
let ng = 0;
try {
  for (const locale of LOCALES) {
    for (const width of WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width, height: 400 }, locale: locale.replace("_", "-") });
      const page = await ctx.newPage();
      await routeMock(page, ORIGIN, DIST);
      await page.goto(`${ORIGIN}${mockPath("preset=same-project&tab=perch")}`);
      await page.waitForSelector(".tabs .tab-btn", { timeout: 15000 });
      if (process.env.CSS) await page.addStyleTag({ content: process.env.CSS });
      // Tries one more picture tab (a copy of the Concierge tab's) before a new tab is built
      if (process.env.EXTRA_ICON_TAB === "1") {
        await page.evaluate(() => {
          const icon = document.querySelector(".tab-btn-concierge");
          const copy = icon.cloneNode(true);
          copy.id = "tab-btn-extra";
          icon.parentElement.insertBefore(copy, document.querySelector(".tab-btn-events"));
        });
      }
      await page.waitForTimeout(300);
      const row = await page.evaluate(() => {
        const tabs = document.querySelector(".tabs");
        const lineHeight = (el) => parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.3;
        const buttons = [...tabs.querySelectorAll(".tab-btn")].map((b) => {
          const r = b.getBoundingClientRect();
          const style = getComputedStyle(b);
          const inner = r.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
          return { id: b.id.replace("tab-btn-", ""), text: b.textContent, w: Math.round(r.width * 10) / 10, h: Math.round(r.height), lines: Math.round(inner / lineHeight(b)) };
        });
        const last = tabs.querySelector(".tab-btn:last-child").getBoundingClientRect();
        const box = tabs.getBoundingClientRect();
        return { buttons, used: Math.round((last.right - box.left) * 10) / 10, room: Math.round(box.width * 10) / 10, overflow: tabs.scrollWidth > tabs.clientWidth + 0.5 || last.right > box.right + 0.5 };
      });
      const broken = row.buttons.filter((b) => b.lines > 1);
      const bad = row.overflow || broken.length > 0;
      if (bad) ng++;
      const tabsText = row.buttons.map((b) => `${b.id}:${b.text || "(icon)"} ${b.w}x${b.h}`).join(" | ");
      console.log(`${bad ? "NG" : "ok"} ${locale} ${width}px used ${row.used}/${row.room} spare ${Math.round((row.room - row.used) * 10) / 10} ${tabsText}`);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
console.log(ng === 0 ? "all fit" : `${ng} NG`);
process.exitCode = ng === 0 ? 0 : 1;
