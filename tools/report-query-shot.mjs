// Shoots the report window's mock for any query, in a headless browser (no window on the screen, unlike
// report-app-shot.sh): one shot per line of SHOTS, `<name> <WxH> <query>`, the query after `view=report&`. For states
// report-window-shot.mjs has no name for, such as R22's line (docs/design/reports.md "Going to the session's pane
// (R22)"). Env: DIST (a NODE_ENV=development build), PLAYWRIGHT, OUT, SHOT_LANG=en|ja, ENGINE (webkit by default:
// the app's WebView is WebKit), DPR, WAIT (ms after the report shows, default 800: a mock press answers after 300)
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, mockSite, shootMocks } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-query-shot", { dev: true });
const OUT = process.env.OUT ?? "/tmp/tomarigi-desktop/report-query-shots";
const LANG = process.env.SHOT_LANG === "en" ? "en" : "ja";
const DPR = Number(process.env.DPR ?? 2);
const WAIT = Number(process.env.WAIT ?? 800);
const shots = (process.env.SHOTS ?? "")
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => {
    const [name, size, query = ""] = l.split(/\s+/);
    const [width, height] = size.split("x").map(Number);
    return {
      name,
      path: join(OUT, `${LANG}-${name}.png`),
      origin: ORIGIN,
      dist: DIST,
      query: `view=report&${query}`,
      viewport: { width, height },
      scale: DPR,
      locale: LANG === "en" ? "en-US" : "ja-JP",
      wait: ".report-markdown h1",
      settle: WAIT,
    };
  });
if (!shots.length) throw new Error("SHOTS=<name> <WxH> <query>, one per line, is required");
mkdirSync(OUT, { recursive: true });

const browser = await launch(process.env.ENGINE ?? "webkit");
let failed;
try {
  failed = await shootMocks(browser, shots);
} finally {
  await browser.close();
}
for (const { name, path } of shots) if (!failed.some((f) => f.name === name)) console.log(path);
if (failed.length) {
  console.error(failed.map((f) => `${f.name}: ${f.message}`).join("\n"));
  process.exit(1);
}
