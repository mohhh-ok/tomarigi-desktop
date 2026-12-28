// Makes every icon of Hatobumi in src-tauri/icons/hatobumi/ from the shapes below: a pigeon folded from a letter, white
// on green (docs/design/reports-app.md "The icon and the menu"). `tauri icon` scales one drawing to every size, and the
// facets of the large one run together at 16 and 32 px, so those sizes have a drawing of fewer faces. macOS only
// (iconutil). Run when a shape or a colour changes:
//   PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/hatobumi-icons.mjs
// SHEET=<file.png> also writes one picture of all sizes on a light and a dark ground, from the files made
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "./mock-browser.mjs";

const OUT = join(import.meta.dirname, "..", "src-tauri", "icons", "hatobumi");

const GROUND = { top: "#35856b", bottom: "#246350", flat: "#2f7a62" };
// The paper's shades, the lightest first
const PAPER = ["#ffffff", "#d8e9e1", "#b0d1c3", "#86b5a2"];

// Points on a square of 100, and the paper's shade, drawn in this order
const LARGE = [
  ["4,40 13,31 15,42", 3],
  ["13,31 19,22 30,20 38,27 40,38 15,42", 0],
  ["15,42 40,38 43,52 28,82 11,66 10,54", 1],
  ["40,38 74,54 28,82 43,52", 2],
  ["28,82 74,54 79,66 58,83", 3],
  ["74,54 96,42 99,54 94,67 79,66", 1],
  ["38,42 64,12 58,50", 2],
  ["64,12 96,0 88,30 74,55 58,50", 0],
];
const SMALL = [
  ["2,41 13,31 19,21 31,19 40,28 42,38 74,53 96,40 100,54 95,69 78,68 58,84 28,84 10,68 9,53 14,44", 1],
  ["28,84 74,53 78,68 58,84", 3],
  ["36,43 62,12 98,-2 90,30 74,56", 0],
];
// Where the wing is cut from the body in the menu bar, which has one colour
const WING_EDGE = "M50 20 L34 44 L77 59";

// The hairline of its own colour closes the gaps antialiasing leaves between faces
const faces = (list) => list.map(([points, shade]) => `<polygon points="${points}" fill="${PAPER[shade]}" stroke="${PAPER[shade]}" stroke-width=".4" stroke-linejoin="round"/>`).join("");
const svg = (box, px, body) => `<svg id="t" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" width="${px}" height="${px}" style="display:block">${body}</svg>`;

const large = (px) =>
  svg(1024, px, `<defs>
    <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${GROUND.top}"/><stop offset="1" stop-color="${GROUND.bottom}"/></linearGradient>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.3"/></filter>
    <filter id="lift" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="1.4" stdDeviation="1.7" flood-color="#000" flood-opacity="0.25"/></filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#ground)" filter="url(#drop)"/>
  <g transform="translate(142 190) scale(7.4)" filter="url(#lift)">${faces(LARGE)}</g>`);
const small = (px) =>
  svg(32, px, `<clipPath id="tile"><rect x="1" y="1" width="30" height="30" rx="6.7"/></clipPath>
  <g clip-path="url(#tile)"><rect width="32" height="32" fill="${GROUND.flat}"/><g transform="translate(2.1 3.3) scale(0.277)">${faces(SMALL)}</g></g>`);
const app = (px) => (px <= 32 ? small(px) : large(px));
// Black on nothing, which macOS colours itself. The dot of a waiting report is drawn on it by the app (hatobumi/menu.rs)
const tray = (px) =>
  svg(22, px, `<mask id="wing"><rect width="22" height="22" fill="#fff"/><path transform="translate(0.8 2) scale(0.204)" d="${WING_EDGE}" stroke="#000" stroke-width="6" fill="none"/></mask>
  <g mask="url(#wing)"><g transform="translate(0.8 2) scale(0.204)">${SMALL.map(([points]) => `<polygon points="${points}"/>`).join("")}</g></g>`);

const browser = await launch("chromium");
const page = await browser.newPage({ deviceScaleFactor: 1 });
const png = async (drawing, px) => {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(`<body style="margin:0;background:transparent">${drawing(px)}</body>`);
  return page.locator("#t").screenshot({ omitBackground: true });
};

/** An .ico whose images are PNGs, as `tauri icon` makes them */
async function ico(sizes) {
  const images = [];
  for (const px of sizes) images.push(await png(app, px));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  images.forEach((image, i) => {
    const entry = 6 + 16 * i;
    head.writeUInt8(sizes[i] % 256, entry);
    head.writeUInt8(sizes[i] % 256, entry + 1);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(image.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += image.length;
  });
  return Buffer.concat([head, ...images]);
}

async function icns() {
  const dir = mkdtempSync(join(tmpdir(), "hatobumi-icons-"));
  const set = join(dir, "icon.iconset");
  mkdirSync(set);
  for (const pt of [16, 32, 128, 256, 512]) {
    // By the size on screen: 32 points on a Retina screen are 64 px and look as small
    const drawing = pt <= 32 ? small : large;
    writeFileSync(join(set, `icon_${pt}x${pt}.png`), await png(drawing, pt));
    writeFileSync(join(set, `icon_${pt}x${pt}@2x.png`), await png(drawing, pt * 2));
  }
  execFileSync("iconutil", ["-c", "icns", set, "-o", join(dir, "icon.icns")]);
  const made = readFileSync(join(dir, "icon.icns"));
  rmSync(dir, { recursive: true });
  return made;
}

mkdirSync(OUT, { recursive: true });
const write = (name, data) => writeFileSync(join(OUT, name), data);
write("32x32.png", await png(app, 32));
write("128x128.png", await png(app, 128));
write("128x128@2x.png", await png(app, 256));
write("icon.ico", await ico([16, 24, 32, 48, 64, 256]));
write("icon.icns", await icns());
write("tray.png", await png(tray, 44));

if (process.env.SHEET) {
  const uri = (data) => `data:image/png;base64,${data.toString("base64")}`;
  const sizes = [[180, await png(app, 360)], [64, await png(app, 128)], [32, await png(small, 64)], [16, await png(small, 32)]];
  const bar = uri(readFileSync(join(OUT, "tray.png")));
  const half = (ground, invert) => {
    const mark = (dot) => `<span style="position:relative;filter:invert(${invert})"><img src="${bar}" width="22" height="22"${dot ? ' style="mask:radial-gradient(circle at 18.5px 4px,transparent 4.4px,#000 4.5px)"' : ""}>${dot ? '<i style="position:absolute;left:15.5px;top:1px;width:6px;height:6px;border-radius:3px;background:#000"></i>' : ""}</span>`;
    return `<div style="background:${ground};display:flex;align-items:center;gap:16px;padding:24px 16px">${sizes.map(([px, data]) => `<img src="${uri(data)}" width="${px}" height="${px}">`).join("")}${mark(false)}${mark(true)}</div>`;
  };
  const sheet = await browser.newPage({ viewport: { width: 940, height: 228 }, deviceScaleFactor: 2 });
  await sheet.setContent(`<style>body{margin:0;display:grid;grid-template-columns:1fr 1fr}img{display:block}</style>${half("#eceae6", 0)}${half("#202024", 1)}`);
  await sheet.screenshot({ path: process.env.SHEET });
}
await browser.close();
console.log(`wrote ${OUT}`);
