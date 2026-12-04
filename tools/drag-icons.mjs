// Makes the icons shown under the pointer while a report's video, audio or a media that isn't a picture is dragged out
// of the window (src-tauri/icons/drag/*.png; docs/design/reports.md "Out of the window (issue #47)"): Material Icons
// "image", "movie", "music_note" (Apache 2.0, the family of the tab's "Drag Indicator"), dark on a light rounded tile so
// they show on a dark or a light desktop. Run once when they change:
//   PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/drag-icons.mjs
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./mock-browser.mjs";

const PX = 64;
const ICONS = {
  image: "M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z",
  movie: "M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4h-4z",
  music_note: "M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z",
};
const OUT = join(import.meta.dirname, "..", "src-tauri", "icons", "drag");
mkdirSync(OUT, { recursive: true });

const browser = await launch("chromium");
const page = await browser.newPage({ viewport: { width: PX, height: PX }, deviceScaleFactor: 1 });
for (const [name, d] of Object.entries(ICONS)) {
  await page.setContent(
    `<body style="margin:0;background:transparent"><div id="t" style="width:${PX}px;height:${PX}px;border-radius:12px;` +
      `background:rgba(250,250,250,.92);box-shadow:inset 0 0 0 1px rgba(0,0,0,.18);display:grid;place-items:center">` +
      `<svg viewBox="0 0 24 24" width="40" height="40"><path fill="#3c3c3c" d="${d}"/></svg></div></body>`,
  );
  await page.locator("#t").screenshot({ path: join(OUT, `${name}.png`), omitBackground: true });
}
await browser.close();
console.log(`wrote ${Object.keys(ICONS).length} icons to ${OUT}`);
