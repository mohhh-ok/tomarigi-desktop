// Makes Hatobumi's menu bar icon (src-tauri/icons/hatobumi/tray.png): an envelope in black on nothing, which macOS
// colours itself. The dot of a waiting report is drawn on it by the app (hatobumi/menu.rs). Run once when it changes:
//   PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/hatobumi-tray-icon.mjs
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { launch } from "./mock-browser.mjs";

const PX = 44;
const OUT = join(import.meta.dirname, "..", "src-tauri", "icons", "hatobumi", "tray.png");
mkdirSync(dirname(OUT), { recursive: true });

const browser = await launch("chromium");
const page = await browser.newPage({ viewport: { width: PX, height: PX }, deviceScaleFactor: 1 });
await page.setContent(
  `<body style="margin:0;background:transparent"><svg id="t" viewBox="0 0 22 22" width="${PX}" height="${PX}" style="display:block" ` +
    `fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
    `<rect x="2.8" y="5" width="16.4" height="12.4" rx="2"/><path d="M3.4 6.4 11 12l7.6-5.6"/></svg></body>`,
);
await page.locator("#t").screenshot({ path: OUT, omitBackground: true });
await browser.close();
console.log(`wrote ${OUT}`);
