// Checks what the report window says and offers when the session can already be closed (docs/design/close-requests.md
// "Reports from a session that can already be closed", "The window") on the mock. Headless, from a dev-flavoured
// `vite build` (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-closable-check.mjs
// Env: ENGINES (default chromium,webkit); OUT, a folder for a shot of each state. Prints one line per check and exits 1
// when any fails
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, lineCheck, mockSite, openMock, recordSent } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-closable", { dev: true });
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const OUT = process.env.OUT;
if (OUT) mkdirSync(OUT, { recursive: true });

const check = lineCheck();
const CLOSE = ".report-close-session";
const READ = ".report-read-button";
const NOTE = ".report-close-session-note";

async function open(browser, state, { list = false, extra = "", viewport = { width: 1000, height: 760 } } = {}) {
  const sent = [];
  const { ctx, page } = await openMock(browser, {
    origin: ORIGIN,
    dist: DIST,
    query: `view=report&${list ? "mockList=closable,read" : "mockReport=closable"}&mockClosable=${state}${extra}`,
    viewport,
    wait: ".report-markdown h1",
    settle: 200,
    before: recordSent(sent),
  });
  return { ctx, page, sent };
}

// Phrase puts zero-width spaces where a line may break
const plain = (text) => text.replaceAll("\u200b", "");
const note = async (page) => plain(await page.$eval(NOTE, (p) => (getComputedStyle(p).visibility === "visible" ? p.textContent : "")));
const notices = async (page) => (await page.$$eval(".report-notice", (ns) => ns.map((n) => n.textContent))).map(plain);
const live = (page, entry) => page.evaluate((detail) => window.dispatchEvent(new CustomEvent("mock-live", { detail })), entry);
// Which of the two has the look of the window's main action, as painted
const mainLook = (page) =>
  page.evaluate(
    ([read, close]) => {
      const color = (s) => {
        const b = document.querySelector(s);
        return b && getComputedStyle(b).color;
      };
      const main = "rgb(232, 194, 126)";
      return [color(read) === main && "read", color(close) === main && "close"].filter(Boolean).join("+");
    },
    [READ, CLOSE],
  );
const typeNote = async (page, text) => {
  await page.fill(".report-note-field textarea", text);
  await page.waitForTimeout(100);
};

for (const engine of ENGINES) {
  const browser = await launch(engine);
  const shoot = async (page, name) => {
    if (!OUT) return;
    // To the very end, as whoever presses the buttons there sees it
    await page.$eval(".report-body", (b) => b.scrollTo(0, b.scrollHeight));
    await page.screenshot({ path: join(OUT, `${engine}-${name}.png`) });
  };
  try {
    {
      const { ctx, page } = await open(browser, "none");
      check(engine, "no flag: nothing said, no press", (await notices(page)).length === 0 && (await page.locator(CLOSE).count()) === 0);
      check(engine, "no flag: the read button is there", (await page.locator(READ).count()) === 1);
      await shoot(page, "none");
      await ctx.close();
    }
    {
      const { ctx, page, sent } = await open(browser, "ready");
      const said = await notices(page);
      check(engine, "ready: said before the report", said.length === 1 && said[0].includes("閉じて大丈夫"), JSON.stringify(said));
      check(engine, "ready: the press and the read button", (await page.locator(CLOSE).isEnabled()) && (await page.locator(READ).isEnabled()));
      check(engine, "ready: nothing said under them", (await note(page)) === "");
      await shoot(page, "ready");
      const sideTop = () => page.$eval(".report-read", (r) => r.getBoundingClientRect().height);
      const height = await sideTop();
      const lefts = () => page.$$eval(".report-read-buttons button", (bs) => bs.map((b) => b.getBoundingClientRect().left).join());
      const places = await lefts();
      check(engine, "ready: closing the session has the main look", (await mainLook(page)) === "close", await mainLook(page));
      await typeNote(page, "待って");
      check(engine, "written: the read button has the main look", (await mainLook(page)) === "read", await mainLook(page));
      check(engine, "written: one line under them", (await page.$$eval(".report-read p", (ps) => ps.length)) === 1);
      check(engine, "written: the buttons keep their places", (await lefts()) === places, `${places} → ${await lefts()}`);
      check(engine, "written: the press goes, with why", (await page.locator(CLOSE).isDisabled()) && (await note(page)).includes("書いた内容を消すと"), await note(page));
      check(engine, "written: described by why", (await page.locator(CLOSE).getAttribute("aria-describedby")) !== null);
      check(engine, "written: the read button stays", await page.locator(READ).isEnabled());
      check(engine, "written: nothing moves", (await sideTop()) === height, `${height} → ${await sideTop()}`);
      await shoot(page, "written");
      await typeNote(page, "");
      check(engine, "taken away: the press comes back", await page.locator(CLOSE).isEnabled());
      await live(page, { closable: "moved-on" });
      await page.waitForTimeout(100);
      const moved = await notices(page);
      check(engine, "moved on while open: no press, and it says so", (await page.locator(CLOSE).count()) === 0 && moved.length === 1 && moved[0].includes("終了リクエスト"), JSON.stringify(moved));
      await shoot(page, "moved-on");
      check(engine, "nothing was sent", sent.length === 0);
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "checking");
      check(engine, "checking: the press waits, with why", (await page.locator(CLOSE).isDisabled()) && (await note(page)) !== "", await note(page));
      await shoot(page, "checking");
      await live(page, { closable: "ready" });
      await page.waitForTimeout(100);
      check(engine, "then ready: pressable", await page.locator(CLOSE).isEnabled());
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "by-hand");
      const said = await notices(page);
      check(engine, "by hand: says the pane, no press", said[0]?.includes("ペイン") && (await page.locator(CLOSE).count()) === 0, JSON.stringify(said));
      await shoot(page, "by-hand");
      await live(page, { withdrawn: true, sessionClosed: true });
      await page.waitForTimeout(100);
      const closed = await notices(page);
      check(engine, "closed by hand: one line, not that nobody waits", closed.length === 1 && closed[0] === "このセッションは閉じられました。", JSON.stringify(closed));
      check(engine, "closed by hand: the report is still read", (await page.locator(".report-markdown h1").count()) === 1 && (await page.locator(".report-read").count()) === 0);
      await shoot(page, "session-closed");
      await ctx.close();
    }
    for (const [state, words] of [["permission-ask", "許可する"], ["permission-refused", "システム設定を開く"]]) {
      const { ctx, page } = await open(browser, state);
      check(engine, `${state}: its button and why`, (await page.locator(CLOSE).textContent()) === words && (await note(page)).includes("許可"));
      await shoot(page, state);
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "ready", { extra: "&mockCloseFails=1" });
      await page.click(CLOSE);
      await page.waitForTimeout(150);
      check(engine, "closing: said, every button held", (await note(page)).includes("閉じています") && (await page.locator(CLOSE).isDisabled()) && (await page.locator(READ).isDisabled()));
      await shoot(page, "closing");
      await page.waitForTimeout(800);
      check(engine, "didn't close: said, every button works again", (await note(page)).includes("閉じられませんでした") && (await page.locator(CLOSE).isEnabled()) && (await page.locator(READ).isEnabled()));
      await shoot(page, "failed");
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "ready", { list: true });
      await page.locator(CLOSE).focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(1000);
      const ended = plain(await page.locator(".report-ended").textContent());
      check(engine, "closed: the next report, and it says the session closed", ended.includes("セッションを閉じました") && (await page.locator(CLOSE).count()) === 0, ended);
      await shoot(page, "next");
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "ready", { viewport: { width: 420, height: 640 } });
      const boxes = await page.$$eval(`${READ}, ${CLOSE}`, (bs) => bs.map((b) => b.getBoundingClientRect().toJSON()));
      const [read, close] = boxes;
      check(engine, "narrow: apart, within the width", (close.left > read.right || close.top > read.bottom) && boxes.every((b) => b.right <= 420), JSON.stringify(boxes));
      await shoot(page, "narrow");
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}
process.exit(check.failed ? 1 : 0);
