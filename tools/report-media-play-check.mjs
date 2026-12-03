// Checks which of the audio and video samples (tools/report-media-samples.sh) a browser plays: each file is put in an
// <audio> or <video> as a blob and read up to its length (loadedmetadata) or its error, with the length printed. The
// report window's own engine (WKWebView) is checked by sending the samples to a dev run; this covers Chrome, and
// Playwright's WebKit for comparison. Files over 20 MB are skipped.
//   SAMPLES=/tmp/tomarigi-desktop/media-samples CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
//     PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-media-play-check.mjs
// Env: ENGINES (default chromium,webkit). Prints a Markdown table
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./mock-browser.mjs";

const SAMPLES = process.env.SAMPLES;
if (!SAMPLES) throw new Error("SAMPLES=<the folder tools/report-media-samples.sh made> is required");
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const KIND = { mp4: "video", mov: "video", webm: "video", ogg: "audio", mp3: "audio", m4a: "audio", aac: "audio", wav: "audio", flac: "audio" };
const files = readdirSync(SAMPLES)
  .filter((f) => KIND[f.split(".").pop()] && statSync(join(SAMPLES, f)).size <= 20 * 1024 * 1024)
  .sort();

console.log(`| file | ${ENGINES.join(" | ")} |`);
console.log(`|---|${ENGINES.map(() => "---").join("|")}|`);
const results = Object.fromEntries(files.map((f) => [f, []]));
for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><body></body>");
    for (const f of files) {
      const kind = f === "opus-audio.webm" ? "audio" : KIND[f.split(".").pop()];
      const got = await page.evaluate(
        async ({ b64, kind }) => {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const el = document.createElement(kind);
          el.preload = "metadata";
          el.src = URL.createObjectURL(new Blob([bytes]));
          document.body.append(el);
          return await new Promise((done) => {
            el.onloadedmetadata = () => done(`plays (${el.duration.toFixed(1)} s)`);
            el.onerror = () => done(`no (error ${el.error?.code ?? "?"})`);
            setTimeout(() => done("no (timed out)"), 8000);
          });
        },
        { b64: readFileSync(join(SAMPLES, f)).toString("base64"), kind },
      );
      results[f].push(got);
    }
  } finally {
    await browser.close();
  }
}
for (const f of files) console.log(`| ${f} | ${results[f].join(" | ")} |`);
