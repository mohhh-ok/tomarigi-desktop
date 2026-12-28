// What the scripts in tools/ and scripts/gallery/ that run the app in Playwright share (some take only the browser): the
// browser, a `vite build` output (DIST) served at a tool's own origin without a dev server or port, no calls out, the mock's
// address, and the Garden's saved positions written with the app's own code. Setup (Playwright, CHROME, DIST): tools/README.md "Playwright".
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const { chromium, webkit } = await import(join(process.env.PLAYWRIGHT ?? "playwright", "index.mjs"));

/**
 * Headless Chromium; CHROME=<path> uses that binary instead of the one matching the Playwright version. engine "webkit"
 * (or ENGINE=webkit) launches Playwright's WebKit instead, the engine of the app's WebView on macOS (WKWebView)
 */
export const launch = (engine = process.env.ENGINE ?? "chromium") =>
  engine === "webkit" ? webkit.launch() : chromium.launch({ executablePath: process.env.CHROME });

/**
 * The `vite build` output a tool serves (DIST, required) and the tool's own origin for it, `http://tomarigi.<name>`.
 * `dev`: the build has to be a NODE_ENV=development one (the report window's mock is only in that)
 */
export function mockSite(name, { dev = false } = {}) {
  const DIST = process.env.DIST;
  if (!DIST) throw new Error(`DIST=<a ${dev ? "NODE_ENV=development " : ""}vite build --outDir directory> is required`);
  return { DIST, ORIGIN: `http://tomarigi.${name}` };
}

/** The mock's path and query: the app reads mock=1 as the mock and panel=0 as no panel; query adds the scene's */
export const mockPath = (query) => `/?mock=1&panel=0&${query}`;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };

// The app's src/lib/garden-layout.ts, bundled for the browser (with idb), at this path under the page's origin
const GARDEN_LAYOUT = "/__tools/garden-layout.js";
let gardenLayoutJs;
const gardenLayout = () =>
  (gardenLayoutJs ??= execFileSync("bun", ["build", join(ROOT, "src/lib/garden-layout.ts"), "--target=browser", "--format=esm"], {
    encoding: "utf8",
  }));

/**
 * Routes a page's requests: to origin, from dist (a `vite build --outDir` directory; paths without a file get
 * index.html, as the dev server does) when given, else on to whatever serves origin; none to api.github.com (no update
 * checks while checking or shooting). Call it again after page.unrouteAll()
 */
export async function routeMock(page, origin, dist) {
  if (dist) {
    await page.route(`${origin}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      let body;
      try {
        body = readFileSync(join(dist, path));
      } catch {
        body = readFileSync(join(dist, "index.html"));
      }
      return route.fulfill({ contentType: TYPES[extname(path)] ?? "text/html", body });
    });
  }
  // Registered after origin/**: Playwright tries the latest route first
  await page.route(`${origin}${GARDEN_LAYOUT}`, (route) => route.fulfill({ contentType: "text/javascript", body: gardenLayout() }));
  await page.route("https://api.github.com/**", (route) => route.abort());
}

/**
 * A check's table of rows, shared by the report tools. `check(...cells, want, found)` adds a row comparing want and
 * found; `step(...cells, scene)` runs one scene, and a scene that throws is a failed row with what it was waiting for,
 * so the others still run. `sceneColumn`: the stopped scene gets a column of its own (tables whose checks have a column
 * for what is checked after the cells), else it is put after the last cell. Read `failed` after the scenes
 */
export function checkTable({ sceneColumn = false } = {}) {
  const table = { rows: [], failed: 0 };
  const add = (cells, ok) => {
    if (!ok) table.failed++;
    table.rows.push(`| ${cells.join(" | ")} | ${ok ? "OK" : "NG"} |`);
  };
  table.check = (...cells) => {
    const [want, found] = cells.slice(-2);
    add(cells, String(want) === String(found));
  };
  table.step = async (...cells) => {
    const scene = cells.pop();
    try {
      await scene();
    } catch (e) {
      const where = String(e.stack).match(/check\.mjs:(\d+)/)?.[1];
      const message = `${String(e.message).split("\n")[0]}${where ? ` at ${where}` : ""}`;
      const label = sceneColumn ? [...cells, "(scene stopped)"] : [...cells.slice(0, -1), `${cells.at(-1)} (scene stopped)`];
      add([...label, "—", message], false);
    }
  };
  return table;
}

/**
 * A check that prints one line, `OK|NG <engine>: <what> (<detail>)`, for the report tools that print lines rather
 * than checkTable's table. Read `check.failed` at the end for the exit code
 */
export function lineCheck() {
  const check = (engine, what, ok, detail = "") => {
    if (!ok) check.failed++;
    console.log(`${ok ? "OK" : "NG"} ${engine}: ${what}${detail ? ` (${detail})` : ""}`);
  };
  check.failed = 0;
  return check;
}

/**
 * Pushes each result the report window's mock logs as sent (its `[mock] report sent` line) onto `sent`. Give it as
 * openMock's `before`, or call it with a page
 */
export const recordSent = (sent) => (page) =>
  page.on("console", async (m) => {
    if (m.text().startsWith("[mock] report sent")) sent.push(await m.args()[1]?.jsonValue());
  });

/**
 * Opens the mock's page at `query` (after mockPath's own) in a new context, routed by routeMock, once `wait` (a
 * selector; null waits for nothing) is there, and `settle` ms after. `before(page)` runs before the page loads (the
 * tool's own routes, init scripts). `context`: more of Playwright's newContext options. Gives the context, the page and
 * its console's lines
 */
export async function openMock(
  browser,
  { origin, dist, query, viewport, scale = 1, locale = "ja-JP", context, before, wait = ".report-markdown", settle = 300 },
) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, locale, ...context });
  try {
    const page = await ctx.newPage();
    const logs = [];
    page.on("console", (m) => logs.push(m.text()));
    await routeMock(page, origin, dist);
    if (before) await before(page);
    await page.goto(`${origin}${mockPath(query)}`);
    if (wait) await page.waitForSelector(wait);
    if (settle) await page.waitForTimeout(settle);
    return { ctx, page, logs };
  } catch (e) {
    await ctx.close();
    throw e;
  }
}

/**
 * Shoots a list of the mock's pages, each `{ name, path }` with openMock's options, into `path`. One that can't be made
 * doesn't stop the others: gives those, `{ name, message }`. `screenshot`: more of Playwright's screenshot options
 */
export async function shootMocks(browser, shots, screenshot) {
  const failed = [];
  for (const { name, path, ...open } of shots) {
    try {
      const { ctx, page } = await openMock(browser, open);
      try {
        await page.screenshot({ path, ...screenshot });
      } finally {
        await ctx.close();
      }
    } catch (e) {
      failed.push({ name, message: String(e.message).split("\n")[0] });
    }
  }
  return failed;
}

/** Puts `window.__png` in the page, for a tool that looks at a shot's pixels: `bitmap` and `pixels` (ImageData) of a
 * PNG given in base64 */
export const addPngReader = (page) =>
  page.evaluate(() => {
    const bitmap = async (b64) => createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const pixels = async (b64) => {
      const bmp = await bitmap(b64);
      const g = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, bmp.width, bmp.height);
    };
    window.__png = { bitmap, pixels };
  });

/**
 * Saves the Garden's positions as a drag does, with the app's saveGardenPositions (src/lib/garden-layout.ts), in the
 * page's origin (routed by routeMock). Load the page again for the Garden to open with them
 */
export const saveGardenPositions = (page, origin, positions) =>
  page.evaluate(async ([url, positions]) => (await import(url)).saveGardenPositions(positions), [`${origin}${GARDEN_LAYOUT}`, positions]);

/**
 * Selects text in the page as a drag over it would and lets the mouse go on it, which opens the report window's box
 * (docs/design/reports.md R6): all of the `nth` element matching `selector`, or with `chars` ([from, to]) that span of
 * its first text node. Returns the selection's rectangle
 */
export async function selectText(page, selector, { nth = 0, chars } = {}) {
  const at = await page.evaluate(
    ([selector, nth, chars]) => {
      const el = document.querySelectorAll(selector)[nth];
      const range = document.createRange();
      if (chars) {
        const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
        range.setStart(text, chars[0]);
        range.setEnd(text, chars[1]);
      } else range.selectNodeContents(el);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      const first = range.getClientRects()[0];
      const r = range.getBoundingClientRect();
      return { x: first.left + 4, y: first.top + first.height / 2, rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right } };
    },
    [selector, nth, chars ?? null],
  );
  await page.mouse.move(at.x, at.y);
  await page.mouse.up();
  return at.rect;
}
