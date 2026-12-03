// One shot of a scene on the stage (stage.mjs), shared by the gallery (shoot.mjs) and the update post's image (tweet.mjs).
// A scene: { query, win, size?, fade?, fit?, ready, positions? } (shoot.mjs's SCENES)
import { mockPath, routeMock, saveGardenPositions } from "../../tools/mock-browser.mjs";
import { STAGE, stage } from "./stage.mjs";

export const ORIGIN = process.env.DIST ? "http://tomarigi.gallery" : "http://localhost:4842";
const STAGE_URL = `${ORIGIN}/__stage.html`;

// winW: put the window at that width and don't let the Concierge tab size it (trial shots of a wider window)
export async function shootScene(page, sc, lang, png, { winW } = {}) {
  const size = sc.size ?? STAGE;
  const fit = sc.fit && !winW;
  const win = winW ? { ...sc.win, w: winW } : sc.win;
  const html = stage({ lang, url: mockPath(sc.query), win, fade: sc.fade, size });
  await page.setViewportSize({ width: size.w, height: size.h });
  // Served from the dev server's origin: a cross-origin frame was drawn at 1x and scaled up
  await page.unrouteAll();
  await routeMock(page, ORIGIN, process.env.DIST);
  await page.route(STAGE_URL, (r) => r.fulfill({ contentType: "text/html", body: html }));
  // The Tauri calls fail in a browser; for fit, concierge_only_fit is kept so the frame can take its size
  if (fit) {
    await page.addInitScript(() => {
      if (!location.search.includes("tab=concierge")) return;
      window.__TAURI_INTERNALS__ = {
        invoke: (cmd, args) => {
          if (cmd === "concierge_only_fit") window.__fit = args;
          return Promise.reject(new Error("no Tauri"));
        },
        transformCallback: () => 0,
      };
    });
  }
  await page.goto(STAGE_URL);
  if (sc.positions) {
    // Saved as a drag saves them, then load the stage again to use them
    await saveGardenPositions(page, ORIGIN, sc.positions);
    await page.goto(STAGE_URL);
  }
  const frame = page.frames().find((f) => f.url().includes("mock=1"));
  await frame.waitForSelector(sc.ready, { timeout: 15000 });
  // Fade until hovered at rest (set by the Rust side in the app)
  if (sc.fade) await frame.evaluate(() => (document.documentElement.dataset.fade = "rest"));
  // The frame takes the size the tab asks for until it stops changing (the tab measures again at the new size)
  for (let i = 0; fit && i < 10; i++) {
    await page.waitForTimeout(500);
    const asked = await frame.evaluate(() => window.__fit);
    if (!asked) continue;
    const changed = await page.evaluate(({ width, height }) => {
      const win = document.querySelector(".win");
      if (win.offsetWidth === width && win.offsetHeight === height) return false;
      Object.assign(win.style, { width: `${width}px`, height: `${height}px` });
      return true;
    }, asked);
    if (!changed) break;
  }
  // Birds fly in when the garden opens; rows fade in
  await page.waitForTimeout(3000);
  await page.screenshot({ path: png });
}
