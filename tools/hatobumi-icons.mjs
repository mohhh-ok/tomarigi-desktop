// Makes every icon of Hatobumi in src-tauri/icons/hatobumi/ from the shapes below: a folded-paper pigeon with a letter in
// its beak, white on green (docs/design/reports-app.md "The icon and the menu"). `tauri icon` scales one drawing to every
// size, and at 16 and 32 px the large one's faces run together and its letter is lost, so those have drawings of their
// own. macOS only (iconutil). Run when a shape or a colour changes:
//   PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/hatobumi-icons.mjs
// SHEET=<file.png> also writes one picture of all sizes on a light and a dark ground, from the files made
// SVG=<file.svg> also writes the large drawing, cut to its tile, for a web page
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "./mock-browser.mjs";

const OUT = join(import.meta.dirname, "..", "src-tauri", "icons", "hatobumi");

const GROUND = { top: "#35856b", bottom: "#246350", flat: "#2f7a62" };
// The paper's shades, the lightest first
const PAPER = ["#ffffff", "#d8e9e1", "#b0d1c3", "#86b5a2"];

const EYE = "#1d3b32";

// Points on a square of 100, and the paper's shade, drawn in this order
const PIGEON = [
  ["79,20 72,11 61,10 53,18 52,30 78,30", 0],
  ["78,30 52,30 54,48 91,58 86,42", 1],
  ["91,58 54,48 58,86 74,84 87,73", 2],
  ["54,48 58,86 40,86 22,74", 3],
  ["30,60 1,76 6,89 38,82", 3],
  ["52,30 30,42 1,76 20,74 46,68 60,50", 0],
  ["60,50 46,68 20,74 1,76", 1],
];
const BEAK = [["89,27 79,20 78,30", 3]];
// The small sizes' pigeon is shorter and its letter larger, with a gap between the two
const COMPACT = "1,86 27,46 29,24 37,13 50,12 58,20 68,31 57,37 58,54 55,72 44,86 22,90";
const COMPACT_BEAK = "55,21 70,33 56,37";
const COMPACT_FACES = [
  ["27,46 50,50 42,72 1,86", 0],
  ["29,24 37,13 50,12 58,20 57,37 29,37", 0],
];

// The hairline of its own colour closes the gaps antialiasing leaves between faces
const faces = (list) => list.map(([points, shade]) => `<polygon points="${points}" fill="${PAPER[shade]}" stroke="${PAPER[shade]}" stroke-width=".4" stroke-linejoin="round"/>`).join("");
const eye = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const LETTER = `<g transform="translate(-3 1) rotate(9 90 28)">${faces([["88,27 119,27 119,49 88,49", 0]])}<path d="M88 27 L103.5 40 L119 27" fill="none" stroke="#6fa48f" stroke-width="1.8" stroke-linejoin="round"/></g>`;
const compact = (body, gap, width) => `<polygon points="${COMPACT}" fill="${body}"/>
  <g transform="rotate(7 66 34)" stroke="${gap}" stroke-width="${width}"><path d="M65 36H105V67H65Z" fill="#fff" paint-order="stroke"/><path d="M65 36 L85 54 L105 36" fill="none"/></g>
  <polygon points="${COMPACT_BEAK}" fill="${body}"/>`;
const svg = (box, px, body) => `<svg id="t" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" width="${px}" height="${px}" style="display:block">${body}</svg>`;

const large = (px) =>
  svg(1024, px, `<defs>
    <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${GROUND.top}"/><stop offset="1" stop-color="${GROUND.bottom}"/></linearGradient>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.3"/></filter>
    <filter id="lift" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="1.4" stdDeviation="1.7" flood-color="#000" flood-opacity="0.25"/></filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#ground)" filter="url(#drop)"/>
  <g transform="translate(176 235) scale(5.6)" filter="url(#lift)">${faces(PIGEON)}${eye(70, 20, 2.4, EYE)}<g filter="url(#lift)">${LETTER}</g>${faces(BEAK)}</g>`);
const tile = (px, body) =>
  svg(32, px, `<clipPath id="tile"><rect x="1" y="1" width="30" height="30" rx="6.7"/></clipPath>
  <g clip-path="url(#tile)"><rect width="32" height="32" fill="${GROUND.flat}"/><g transform="translate(2.8 3.2) scale(0.25)">${body}</g></g>`);
const small = (px) => tile(px, `${compact(PAPER[1], GROUND.flat, 6)}${faces(COMPACT_FACES)}${eye(47, 24, 4, EYE)}`);
const tiny = (px) => tile(px, `${compact("#fff", GROUND.flat, 8)}${eye(47, 25, 5, GROUND.flat)}`);
const drawingFor = (points) => (points < 32 ? tiny : points === 32 ? small : large);
const app = (px) => drawingFor(px)(px);
// Black on nothing, which macOS colours itself. The dot of a waiting report is drawn on it by the app (hatobumi/menu.rs)
const tray = (px) =>
  svg(22, px, `<mask id="shape"><g transform="translate(0.4 2.2) scale(0.198)">${compact("#fff", "#000", 8)}${eye(47, 25, 5, "#000")}</g></mask>
  <rect width="22" height="22" mask="url(#shape)"/>`);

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
    const drawing = drawingFor(pt);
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

if (process.env.SVG) writeFileSync(process.env.SVG, large(824).replace('viewBox="0 0 1024 1024"', 'viewBox="100 100 824 824"').replace(' filter="url(#drop)"', ""));

if (process.env.SHEET) {
  const uri = (data) => `data:image/png;base64,${data.toString("base64")}`;
  const sizes = [[180, await png(app, 360)], [64, await png(app, 128)], [32, await png(small, 64)], [16, await png(tiny, 32)]];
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
