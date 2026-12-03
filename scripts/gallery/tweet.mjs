// Shoots the image for an update post on X (docs/sns.md "画像"): one scene from a scene file
// (scripts/gallery/tweet/<version>.json), on the gallery's stage, 16:9, as a PNG in ~/Downloads.
//   PLAYWRIGHT=/tmp/pw/node_modules/playwright node scripts/gallery/tweet.mjs scripts/gallery/tweet/<version>.json
// Needs `bun run dev:web` (port 4842) or DIST=, as shoot.mjs. OUT=<directory> writes there instead of ~/Downloads.
// Also writes a copy 500px wide (the width the timeline shows it at) to /tmp/tomarigi-desktop, to check that the change
// reads there; it is only for that check, so it stays out of ~/Downloads
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { launch } from "../../tools/mock-browser.mjs";
import { shootScene } from "./shot.mjs";

const file = process.argv[2];
if (!file) throw new Error("usage: tweet.mjs <scene file>");
const sc = JSON.parse(readFileSync(file, "utf8"));
// Every post's image is 2400px wide; a smaller stage makes the window larger in it
const WIDTH = 2400;
const CHECK = "/tmp/tomarigi-desktop";
mkdirSync(CHECK, { recursive: true });
const out = resolve(process.env.OUT ?? join(homedir(), "Downloads"));
const images = resolve(new URL("../../docs/images/", import.meta.url).pathname);
// The gallery's images are not for one post (docs/sns.md "画像")
if (`${out}/`.startsWith(`${images}/`)) throw new Error(`not under docs/images: ${out}`);
if (!sc.version || !sc.size) throw new Error("the scene file needs version and size");
if (sc.size.w * 9 !== sc.size.h * 16) throw new Error(`size must be 16:9: ${sc.size.w}x${sc.size.h}`);

const browser = await launch();
try {
  for (const lang of sc.langs ?? ["ja"]) {
    const ctx = await browser.newContext({ viewport: { width: sc.size.w, height: sc.size.h }, deviceScaleFactor: WIDTH / sc.size.w, locale: lang === "ja" ? "ja-JP" : "en-US" });
    const page = await ctx.newPage();
    const png = join(out, `tomarigi-${sc.version}-tweet-${lang}.png`);
    await shootScene(page, sc, lang, png);
    const small = join(CHECK, `tomarigi-${sc.version}-tweet-${lang}-500.png`);
    execFileSync("sips", ["-Z", "500", png, "--out", small], { stdio: "ignore" });
    console.log(png);
    console.log(small);
    await ctx.close();
  }
} finally {
  await browser.close();
}
