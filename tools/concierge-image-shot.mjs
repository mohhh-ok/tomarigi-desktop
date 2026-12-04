// Shoots the concierge's own image (docs/design/concierge.md "Concierge", issue #42) in the mock, for a UI check: the
// settings section before an image, the part-shown editor (as opened, and after moving and resizing the square), after
// "Use this image", each refusal, a look of "own" with no image, and the image where the concierge is shown (the Garden,
// the Concierge tab, the Perch line, the tab row). Headless, from a `vite build` output, with no dev server or port
// (setup and the build: tools/README.md "Playwright"):
//   DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright IMAGES=<folder> \
//     OUT=/tmp/tomarigi-desktop/concierge-image-shots node tools/concierge-image-shot.mjs
// IMAGES holds the files picked: wide.jpg (a wide photo), transparent.png (transparent around a shape), bounce.gif
// (animated), logo.svg, notes.png (text named .png) and tiny.png (8×8). The mock takes them through the page's own
// <input type=file> (the app's file dialog is Rust's), so the kind and size checks are the mock's copy of Rust's.
// Env: LANGS (default en,ja), SIZES (default 760x560,560x420), ENGINE (default chromium; webkit for the app's engine).
// Prints each path, and whether two shots of the Garden 400 ms apart differ while the GIF is the concierge (it moves)
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, mockPath, mockSite, routeMock } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("concierge-image-shot");
const OUT = process.env.OUT ?? "/tmp/tomarigi-desktop/concierge-image-shots";
const IMAGES = process.env.IMAGES;
if (!IMAGES) throw new Error("IMAGES=<a folder with the test images> is required");
const LANGS = (process.env.LANGS ?? "en,ja").split(",");
const SIZES = (process.env.SIZES ?? "760x560,560x420").split(",").map((s) => s.split("x").map(Number));
mkdirSync(OUT, { recursive: true });

const settings = mockPath("view=settings&section=concierge");
const MAIN_SCENES = [
  ["garden", "preset=same-project&concierge=", ".garden-node.concierge"],
  ["concierge-tab", "preset=same-project&tab=concierge&concierge=", ".concierge-status"],
  ["perch", "preset=same-project&tab=perch&concierge=", ".concierge-line"],
];

async function pick(page, file) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".concierge-image-actions button").first().click()]);
  await chooser.setFiles(join(IMAGES, file));
  await page.waitForTimeout(300);
}

async function shot(page, name) {
  const path = join(OUT, `${name}.png`);
  await page.locator(".settings-content").evaluate((e) => {
    const section = e.querySelector(".concierge-settings");
    if (section) e.scrollTo(0, section.offsetTop - 8);
  }).catch(() => {});
  await page.waitForTimeout(150);
  await page.screenshot({ path });
  console.log(path);
}

const browser = await launch();
try {
  for (const lang of LANGS) {
    for (const [w, h] of SIZES) {
      const tag = `${lang}-${w}x${h}`;
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, locale: lang === "ja" ? "ja-JP" : "en-US" });
      const page = await ctx.newPage();
      await routeMock(page, ORIGIN, DIST);
      await page.goto(`${ORIGIN}${settings}`);
      await page.waitForSelector(".concierge-settings", { timeout: 15000 });
      await shot(page, `1-before-${tag}`);

      await pick(page, "wide.jpg");
      await page.waitForSelector(".concierge-crop");
      await page.locator(".concierge-crop").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(OUT, `2-editor-${tag}.png`) });
      console.log(join(OUT, `2-editor-${tag}.png`));
      // Smaller, then moved right onto the red circle
      await page.locator(".concierge-crop-size input").fill("0.45");
      const sq = await page.locator(".concierge-crop-square").boundingBox();
      await page.mouse.move(sq.x + sq.width / 2, sq.y + sq.height / 2);
      await page.mouse.down();
      await page.mouse.move(sq.x + sq.width / 2 + 45, sq.y + sq.height / 2, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(OUT, `3-editor-moved-${tag}.png`) });
      console.log(join(OUT, `3-editor-moved-${tag}.png`));

      await page.locator(".concierge-crop-use").click();
      await page.waitForSelector(".concierge-crop", { state: "detached" });
      await shot(page, `4-after-${tag}`);

      for (const [file, name] of [["logo.svg", "svg"], ["notes.png", "kind"], ["tiny.png", "too-small"]]) {
        await pick(page, file);
        await page.waitForSelector(".concierge-image-refused");
        await shot(page, `5-refused-${name}-${tag}`);
      }
      await ctx.close();
    }
  }

  // Where the concierge is shown, with an opaque photo, a transparent image and the GIF (one language and size: the
  // window's own). In the Garden it prints the drawn width of the concierge and of the session birds, so a small drawing
  // can be told from a small box
  for (const [file, label] of [["wide.jpg", "opaque"], ["transparent.png", "transparent"], ["bounce.gif", "gif"]]) {
    const ctx = await browser.newContext({ viewport: { width: 340, height: 560 }, deviceScaleFactor: 2, locale: "ja-JP" });
    const page = await ctx.newPage();
    await routeMock(page, ORIGIN, DIST);
    await page.goto(`${ORIGIN}${settings}`);
    await page.waitForSelector(".concierge-settings", { timeout: 15000 });
    await pick(page, file);
    await page.locator(".concierge-crop-use").click();
    await page.waitForSelector(".concierge-crop", { state: "detached" });
    for (const [name, query, wait] of MAIN_SCENES) {
      await page.goto(`${ORIGIN}${mockPath(query)}`);
      await page.waitForSelector(wait, { timeout: 15000 });
      await page.waitForTimeout(500);
      const path = join(OUT, `6-${label}-${name}.png`);
      await page.screenshot({ path });
      console.log(path);
      if (name === "garden") {
        const widths = await page.evaluate(() => ({
          concierge: document.querySelector(".garden-node.concierge .concierge-glyph")?.getBoundingClientRect().width,
          birds: [...document.querySelectorAll(".garden-node:not(.concierge) .bird-glyph-img")].map((e) => e.getBoundingClientRect().width),
        }));
        console.log(`${label}: concierge drawn ${widths.concierge}px wide, session birds ${widths.birds.join(", ")}px`);
      }
      if (label === "gif" && name === "garden") {
        const box = await page.locator(".garden-node.concierge .concierge-glyph-own").boundingBox();
        const a = await page.screenshot({ clip: box });
        await page.waitForTimeout(400);
        const b = await page.screenshot({ clip: box });
        console.log(`gif moves in the Garden: ${!a.equals(b)}`);
      }
    }
    await ctx.close();
  }

  // "own" chosen in the settings file with no image: the owl, and the note in settings
  const ctx = await browser.newContext({ viewport: { width: 760, height: 560 }, deviceScaleFactor: 2, locale: "ja-JP" });
  const page = await ctx.newPage();
  await routeMock(page, ORIGIN, DIST);
  await page.goto(`${ORIGIN}${settings}`);
  await page.waitForSelector(".concierge-settings", { timeout: 15000 });
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("tomarigi", 1);
        open.onsuccess = () => {
          const tx = open.result.transaction("kv", "readwrite");
          tx.objectStore("kv").put("own", "conciergeLook");
          tx.oncomplete = resolve;
          tx.onerror = reject;
        };
        open.onerror = reject;
      }),
  );
  await page.reload();
  await page.waitForSelector(".concierge-settings", { timeout: 15000 });
  await shot(page, "7-own-missing-ja-760x560");
  await ctx.close();
} finally {
  await browser.close();
}
