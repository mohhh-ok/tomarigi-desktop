// Shoots the display names whose end tells sessions apart (docs/design/display-names.md "Display names") in Perch, the
// Garden and Recent activity of the mock, at given window widths, and prints each such name as laid out: the width it
// has, its start's and end's widths against their text's, and which of them are cut with "…". A name with room to
// spare should show whole; one without should give each part up to half and the shorter part its whole width.
// Headless, from a `vite build` output (setup and the build: tools/README.md "Playwright"):
//   DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/name-shots \
//     node tools/session-name-shot.mjs
// Env: ENGINES (default chromium,webkit), PRESET (default same-project-folders), SHOT_LANG (ja or en, default ja), DPR
// (default 2), SCENES (comma-separated tab:width, default perch:260,perch:480,events:260,events:480,garden:340,garden:600),
// HEIGHT (default 520).
// Writes <OUT>/<tab>-<engine>-<width>.png and <OUT>/<tab>-<engine>-<width>.txt, and prints each path and the names
import { join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { launch, mockPath, mockSite, routeMock } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("session-name-shot");
const OUT = process.env.OUT ?? "/tmp/tomarigi-desktop/session-name-shot";
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const PRESET = process.env.PRESET ?? "same-project-folders";
const LANG = process.env.SHOT_LANG === "en" ? "en" : "ja";
const DPR = Number(process.env.DPR ?? 2);
const HEIGHT = Number(process.env.HEIGHT ?? 520);
const SCENES = (process.env.SCENES ?? "perch:260,perch:480,events:260,events:480,garden:340,garden:600")
  .split(",")
  .map((s) => s.split(":"))
  .map(([tab, w]) => ({ tab, w: Number(w) }));
// The element around each name, per tab (sessionNameClass in src/perch/session-name.tsx is on it)
const NAME_OF = { perch: ".bird-row-name", events: ".event-card-project", garden: ".garden-name" };
mkdirSync(OUT, { recursive: true });

let failed = false;
for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    for (const { tab, w } of SCENES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: HEIGHT }, deviceScaleFactor: DPR, locale: LANG === "en" ? "en-US" : "ja-JP" });
      const page = await ctx.newPage();
      await routeMock(page, ORIGIN, DIST);
      await page.goto(`${ORIGIN}${mockPath(`preset=${PRESET}&tab=${tab}&concierge=`)}`);
      await page.waitForSelector(`${NAME_OF[tab]}.session-name-split`, { timeout: 15000 });
      // Birds fly in and rows fade in; the fonts load
      await page.waitForTimeout(2500);
      const png = join(OUT, `${tab}-${engine}-${w}.png`);
      await page.screenshot({ path: png });
      const rows = await page.evaluate((sel) => {
        const cut = (e) => (e.scrollWidth > e.clientWidth + 0.5 ? "…" : " ");
        return [...document.querySelectorAll(`${sel}.session-name-split`)]
          .filter((e) => e.offsetParent !== null)
          .map((e) => {
            const head = e.querySelector(".session-name-head");
            const tail = e.querySelector(".session-name-tail");
            // Empty room on the name's own line, right of it and of anything else on that line, inside the parent
            const parent = e.parentElement;
            const pr = parent.getBoundingClientRect();
            const ps = getComputedStyle(parent);
            const r = e.getBoundingClientRect();
            const onLine = [...parent.children].filter((c) => {
              const cr = c.getBoundingClientRect();
              return cr.width > 0 && cr.top < r.bottom && cr.bottom > r.top;
            });
            const rightmost = Math.max(...onLine.map((c) => c.getBoundingClientRect().right));
            // A fixed cap in px is the design's (the Garden's 110px), not room taken from the name
            const max = getComputedStyle(e).maxWidth;
            const atCap = max.endsWith("px") && r.width >= parseFloat(max) - 0.5;
            return {
              name: e.textContent,
              box: e.clientWidth,
              room: atCap ? 0 : Math.round(pr.right - parseFloat(ps.paddingRight) - parseFloat(ps.borderRightWidth) - rightmost),
              head: [head.clientWidth, head.scrollWidth, cut(head)],
              tail: [tail.clientWidth, tail.scrollWidth, cut(tail)],
            };
          });
      }, NAME_OF[tab]);
      const lines = rows.map((r) => {
        const whole = r.head[2] === " " && r.tail[2] === " ";
        // Cut while the two parts' text would fit in its width, or while its line has empty room after it (the parent
        // could have given it more), or laid out with no width
        const bad = (!whole && (r.head[1] + r.tail[1] <= r.box || r.room > 2)) || r.box === 0;
        if (bad) failed = true;
        return `${bad ? "NG" : "ok"} box ${r.box}px room ${r.room}px | start ${r.head[0]}/${r.head[1]}${r.head[2]} | end ${r.tail[0]}/${r.tail[1]}${r.tail[2]} | ${r.name}`;
      });
      const txt = join(OUT, `${tab}-${engine}-${w}.txt`);
      writeFileSync(txt, `${lines.join("\n")}\n`);
      console.log(`${png}\n${lines.join("\n")}`);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}
process.exit(failed ? 1 : 0);
