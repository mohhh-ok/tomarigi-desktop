// Shoots a fixed list of the mock's screens so that two builds can be compared pixel by pixel, for a change that must
// not alter what is seen: the clock stands at one time, Math.random gives one sequence and motion is off, and the shots
// that differ from another run's are named. Setup and DIST (a NODE_ENV=development build): tools/README.md "mock-shots.mjs".
//   node tools/mock-shots.mjs shoot <out>          (env: DIST, PLAYWRIGHT, ONLY=<part of a name>)
//   node tools/mock-shots.mjs compare <a> <b>      (rc 1 when a shot differs or is in one of them only)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, mockPath, mockSite, routeMock } from "./mock-browser.mjs";

const NOW = new Date("2026-01-15T10:00:00Z");
const LANGS = { ja: "ja-JP", en: "en-US" };

/** name, size, the query after mock=1&panel=0, and what has to be there before the shot */
const SCENES = [
  ["garden-reports5", [340, 480], "preset=same-project&reports=5", ".report-lines"],
  ["garden-close-requests", [340, 480], "preset=same-project&reports=2&closeRequests=1", ".close-request-line"],
  ["concierge-reports5", [340, 480], "preset=same-project&reports=5&tab=concierge", ".report-lines"],
  ["concierge-close-requests", [340, 480], "preset=same-project&reports=2&closeRequests=1&tab=concierge", ".close-request-line"],
  ["settings-reports", [760, 1400], "view=settings&section=reports", "button"],
  ["settings-reports-on", [760, 1400], "view=settings&section=reports&mockSkills=ours,ours", "button"],
  ["report-list", [1200, 720], "view=report&mockList=sample,draft,withdrawn", ".report-markdown"],
  ["report-list-narrow", [420, 720], "view=report&mockList=sample,draft,withdrawn&mockListOpen=1", ".report-markdown"],
  ["report-closable", [1200, 720], "view=report&mockReport=closable", ".report-markdown"],
  ["report-ended", [1200, 720], "view=report&mockReport=sample&mockReach=ended", ".report-markdown"],
  ["report-went-permission", [600, 720], "view=report&mockReport=sample&mockWent=permission&mockPress=1", ".report-markdown"],
  ["report-secrets", [1200, 720], "view=report&mockReport=secrets", ".report-markdown"],
];

async function shoot(out) {
  const { DIST, ORIGIN } = mockSite("mock-shots", { dev: true });
  const scenes = SCENES.filter(([name]) => name.includes(process.env.ONLY ?? ""));
  if (!scenes.length) throw new Error(`ONLY=${process.env.ONLY} names no scene`);
  mkdirSync(out, { recursive: true });
  const browser = await launch("webkit");
  const failed = [];
  // Kept and compared, not failed on: outside the app some pages always fail to reach Tauri
  const pageErrors = {};
  try {
    for (const [lang, locale] of Object.entries(LANGS)) {
      for (const [name, [width, height], query, wait] of scenes) {
        const ctx = await browser.newContext({ viewport: { width, height }, locale, timezoneId: "UTC", reducedMotion: "reduce" });
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        try {
          await page.clock.setFixedTime(NOW);
          await page.addInitScript(() => {
            let seed = 1;
            Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
          });
          await routeMock(page, ORIGIN, DIST);
          await page.goto(`${ORIGIN}${mockPath(query)}`);
          await page.waitForSelector(wait, { timeout: 10_000 });
          // Past the poll (3 s), so the lines made from the birds of a later scan are what is shot
          await page.waitForTimeout(4_000);
          await page.screenshot({ path: join(out, `${lang}-${name}.png`), animations: "disabled", caret: "hide" });
          pageErrors[`${lang}-${name}.png`] = [...new Set(errors)].sort();
        } catch (e) {
          failed.push(`${lang}-${name}: ${String(e.message).split("\n")[0]}`);
        } finally {
          await ctx.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(out, "page-errors.json"), JSON.stringify(pageErrors, null, 2));
  console.log(`${scenes.length * 2 - failed.length} shots in ${out}`);
  if (failed.length) throw new Error(`not shot:\n${failed.join("\n")}`);
}

/** The pixels that differ, drawn on a canvas: the PNG's bytes can differ with the same picture */
async function compare(a, b) {
  const names = (dir) => readdirSync(dir).filter((f) => f.endsWith(".png"));
  const all = [...new Set([...names(a), ...names(b)])].sort();
  if (!all.length) throw new Error(`no shots in ${a} and ${b}`);
  const url = (dir, f) => `data:image/png;base64,${readFileSync(join(dir, f)).toString("base64")}`;
  const errors = (dir) => JSON.parse(readFileSync(join(dir, "page-errors.json"), "utf8"));
  const [errorsA, errorsB] = [errors(a), errors(b)];
  const browser = await launch("webkit");
  let differ = 0;
  try {
    const page = await browser.newPage();
    for (const f of all) {
      let said;
      if (!names(a).includes(f) || !names(b).includes(f)) said = "in one of them only";
      else {
        const pixels = await page.evaluate(async (urls) => {
          const [x, y] = await Promise.all(
            urls.map(async (u) => {
              const img = new Image();
              img.src = u;
              await img.decode();
              const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
              const g = c.getContext("2d");
              g.drawImage(img, 0, 0);
              return g.getImageData(0, 0, c.width, c.height);
            }),
          );
          if (x.width !== y.width || x.height !== y.height) return -1;
          let n = 0;
          for (let i = 0; i < x.data.length; i += 4)
            if (x.data[i] !== y.data[i] || x.data[i + 1] !== y.data[i + 1] || x.data[i + 2] !== y.data[i + 2] || x.data[i + 3] !== y.data[i + 3]) n++;
          return n;
        }, [url(a, f), url(b, f)]);
        said = pixels === 0 ? undefined : pixels < 0 ? "another size" : `${pixels} pixels differ`;
        if (!said && JSON.stringify(errorsA[f]) !== JSON.stringify(errorsB[f])) said = `other page errors: ${errorsB[f]}`;
      }
      if (said) differ++;
      console.log(`${said ? "NG" : "OK"} ${f}${said ? `: ${said}` : ""}`);
    }
  } finally {
    await browser.close();
  }
  console.log(`${all.length - differ} of ${all.length} the same`);
  if (differ) process.exitCode = 1;
}

const [what, ...dirs] = process.argv.slice(2);
if (what === "shoot" && dirs.length === 1) await shoot(dirs[0]);
else if (what === "compare" && dirs.length === 2) await compare(...dirs);
else throw new Error("usage: mock-shots.mjs shoot <out> | compare <a> <b>");
