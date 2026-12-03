// Checks that the report window loads images only from blob URLs (docs/design/reports.md "Images (R13)"): the
// Content-Security-Policy meta that boot.tsx adds for `view=report` is enforced although it is added by script. In the
// mock's report window, puts an <img> on the page with a blob URL, a data URL and a URL on the page's own origin, and
// prints which loaded, in Chromium and WebKit. Same `DIST` as report-window-shot.mjs:
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-csp-check.mjs
// Env: ENGINES (default chromium,webkit). Exits 1 when anything but the blob loads, or the blob doesn't
import { launch, mockPath, routeMock } from "./mock-browser.mjs";

const DIST = process.env.DIST;
if (!DIST) throw new Error("DIST=<a NODE_ENV=development vite build --outDir directory> is required");
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const ORIGIN = "http://tomarigi.report-csp";
// A 1×1 PNG
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

let failed = 0;
for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    const page = await browser.newPage();
    await routeMock(page, ORIGIN, DIST);
    const probes = [];
    await page.route(`${ORIGIN}/probe.png`, (route) => {
      probes.push(route.request().url());
      route.fulfill({ body: Buffer.from(PNG_BASE64, "base64"), contentType: "image/png" });
    });
    await page.goto(`${ORIGIN}${mockPath("view=report&mockReport=images")}`);
    await page.waitForSelector(".report-image", { timeout: 15000 });
    const meta = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content);
    const loaded = await page.evaluate(async (png) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const sources = {
        blob: URL.createObjectURL(new Blob([bytes], { type: "image/png" })),
        data: `data:image/png;base64,${png}`,
        "same origin": `${location.origin}/probe.png`,
      };
      const out = {};
      for (const [name, src] of Object.entries(sources)) {
        out[name] = await new Promise((done) => {
          const img = new Image();
          img.onload = () => done(true);
          img.onerror = () => done(false);
          setTimeout(() => done(false), 3000);
          img.src = src;
          document.body.append(img);
        });
      }
      return out;
    }, PNG_BASE64);
    const want = { blob: true, data: false, "same origin": false };
    for (const [name, got] of Object.entries(loaded)) {
      const ok = got === want[name];
      if (!ok) failed++;
      console.log(`${engine}\t${name}\t${got ? "loaded" : "blocked"}\t${ok ? "OK" : "NG"}`);
    }
    console.log(`${engine}\tmeta\t${meta ?? "(none)"}\trequests to the origin: ${probes.length}`);
  } finally {
    await browser.close();
  }
}
process.exit(failed ? 1 : 0);
