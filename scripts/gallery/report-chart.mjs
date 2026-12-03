// Makes the PNG chart that the gallery's report window carries (mockReport=gallery, src/perch/mock-assets/), English and
// Japanese: the blog's build time before and after the tag pages, as a plotting library draws it. A raster image, so it
// reads as an image put in the report, not as part of the report's text (the user: 「画像はちゃんと画像とわかるがぞうにして」)
//   PLAYWRIGHT=/tmp/pw/node_modules/playwright node scripts/gallery/report-chart.mjs
import { join } from "node:path";
import { launch } from "../../tools/mock-browser.mjs";

const OUT = new URL("../../src/perch/mock-assets/", import.meta.url).pathname;
// The size it shows at in the report window (CSS px): the report shows an image narrower than the text at its own size
// (`.report-image` only narrows a wide one), and the window has this much room under the list above the note's block
const W = 300;
const H = 120;
const TEXT = {
  ja: { title: "ビルドの時間（秒）", bars: ["タグのページの前", "タグのページの後"] },
  en: { title: "Build time (s)", bars: ["Before tag pages", "After tag pages"] },
};

function draw({ title, bars }, w, h) {
  const c = document.createElement("canvas");
  // At 1x: an image narrower than the text isn't enlarged, so the file's size is the size it shows at
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  const font = (px, weight = 400) => `${weight} ${px}px "Hiragino Sans", "Helvetica Neue", sans-serif`;
  g.fillStyle = "#222";
  g.font = font(12, 600);
  g.textAlign = "center";
  g.fillText(title, w / 2, 18);
  const left = 34;
  const right = w - 12;
  const top = 30;
  const bottom = h - 26;
  const max = 5;
  const y = (v) => bottom - (v / max) * (bottom - top);
  g.font = font(9);
  g.textAlign = "right";
  for (let v = 0; v <= max; v++) {
    g.strokeStyle = v === 0 ? "#555" : "#e3e3e3";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(left, Math.round(y(v)) + 0.5);
    g.lineTo(right, Math.round(y(v)) + 0.5);
    g.stroke();
    g.fillStyle = "#555";
    g.fillText(String(v), left - 6, y(v) + 3);
  }
  const values = [4.1, 4.6];
  const colors = ["#8fa9c9", "#e08a3c"];
  const slot = (right - left) / values.length;
  values.forEach((v, i) => {
    const x = left + slot * i + slot * 0.25;
    const bw = slot * 0.5;
    g.fillStyle = colors[i];
    g.fillRect(x, y(v), bw, bottom - y(v));
    g.fillStyle = "#222";
    g.textAlign = "center";
    g.font = font(10, 600);
    g.fillText(v.toFixed(1), x + bw / 2, y(v) - 4);
    g.font = font(9.5);
    g.fillText(bars[i], x + bw / 2, bottom + 14);
  });
  return c.toDataURL("image/png");
}

const browser = await launch();
try {
  const page = await browser.newPage();
  for (const lang of ["ja", "en"]) {
    const url = await page.evaluate(`(${draw})(${JSON.stringify(TEXT[lang])}, ${W}, ${H})`);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(OUT, `gallery-build-time-${lang}.png`), Buffer.from(url.split(",")[1], "base64"));
    console.log(`gallery-build-time-${lang}.png`);
  }
} finally {
  await browser.close();
}
