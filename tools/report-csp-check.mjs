// Checks that the report window loads images and audio only from its copies (docs/design/reports.md "Images (R13)",
// "Audio and video (R13)"); in the mock those are blob URLs. The
// Content-Security-Policy meta that boot.tsx adds for `view=report` is enforced although it is added by script. In the
// mock's report window, puts an image (blob, data, the page's own origin) and an audio player (blob, own origin), and
// prints which loaded, in Chromium and WebKit. Same `DIST` as report-window-shot.mjs:
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-csp-check.mjs
// Env: ENGINES (default chromium,webkit). Exits 1 when anything but a blob loads or is even asked for, or a blob doesn't
import { launch, mockPath, routeMock } from "./mock-browser.mjs";

const DIST = process.env.DIST;
if (!DIST) throw new Error("DIST=<a NODE_ENV=development vite build --outDir directory> is required");
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const ORIGIN = "http://tomarigi.report-csp";
// A 1×1 PNG
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** A second of silence as 8 kHz 16-bit mono WAV */
function silentWav() {
  const data = 16000;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  return b;
}
const WAV = silentWav();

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
    await page.route(`${ORIGIN}/probe.wav`, (route) => {
      probes.push(route.request().url());
      route.fulfill({ body: WAV, contentType: "audio/wav" });
    });
    await page.goto(`${ORIGIN}${mockPath("view=report&mockReport=images")}`);
    await page.waitForSelector(".report-image", { timeout: 15000 });
    const meta = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content);
    const loaded = await page.evaluate(async ({ png, wavBase64 }) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const sources = {
        blob: URL.createObjectURL(new Blob([bytes], { type: "image/png" })),
        data: `data:image/png;base64,${png}`,
        "same origin": `${location.origin}/probe.png`,
      };
      const out = {};
      for (const [name, src] of Object.entries(sources)) {
        out[`image, ${name}`] = await new Promise((done) => {
          const img = new Image();
          img.onload = () => done(true);
          img.onerror = () => done(false);
          setTimeout(() => done(false), 3000);
          img.src = src;
          document.body.append(img);
        });
      }
      const wav = Uint8Array.from(atob(wavBase64), (c) => c.charCodeAt(0));
      const audio = {
        blob: URL.createObjectURL(new Blob([wav], { type: "audio/wav" })),
        "same origin": `${location.origin}/probe.wav`,
      };
      for (const [name, src] of Object.entries(audio)) {
        out[`audio, ${name}`] = await new Promise((done) => {
          const el = document.createElement("audio");
          el.preload = "metadata";
          el.onloadedmetadata = () => done(true);
          el.onerror = () => done(false);
          setTimeout(() => done(false), 3000);
          el.src = src;
          document.body.append(el);
        });
      }
      return out;
    }, { png: PNG_BASE64, wavBase64: WAV.toString("base64") });
    const want = {
      "image, blob": true,
      "image, data": false,
      "image, same origin": false,
      "audio, blob": true,
      "audio, same origin": false,
    };
    for (const [name, got] of Object.entries(loaded)) {
      const ok = got === want[name];
      if (!ok) failed++;
      console.log(`${engine}\t${name}\t${got ? "loaded" : "blocked"}\t${ok ? "OK" : "NG"}`);
    }
    if (probes.length) failed++;
    console.log(`${engine}\tmeta\t${meta ?? "(none)"}\trequests to the origin: ${probes.length}`);
  } finally {
    await browser.close();
  }
}
process.exit(failed ? 1 : 0);
