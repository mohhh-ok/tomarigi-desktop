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
const SEND = ".report-send-buttons .report-primary:not(:disabled)";

async function open(browser, state, { list = false, extra = "", viewport = { width: 1000, height: 760 }, locale } = {}) {
  const sent = [];
  const { ctx, page } = await openMock(browser, {
    origin: ORIGIN,
    dist: DIST,
    query: `view=report&${list ? `mockList=${list === true ? "closable,read" : list}` : "mockReport=closable"}&mockClosable=${state}${extra}`,
    viewport,
    wait: ".report-markdown h1",
    settle: 200,
    locale,
    before: recordSent(sent),
  });
  return { ctx, page, sent };
}

// Phrase puts zero-width spaces where a line may break
const plain = (text) => text.replaceAll("\u200b", "");
const note = async (page) => plain(await page.$eval(NOTE, (p) => (getComputedStyle(p).visibility === "visible" ? p.textContent : "")));
const notices = async (page) => (await page.$$eval(".report-notice", (ns) => ns.map((n) => n.textContent))).map(plain);
const live = (page, entry) => page.evaluate((detail) => window.dispatchEvent(new CustomEvent("mock-live", { detail })), entry);
// Which of the two, and "Send to AI" when it can be pressed, has the look of the window's main action, as painted
const mainLook = (page) =>
  page.evaluate(
    ([read, close, send]) => {
      const color = (s) => {
        const b = document.querySelector(s);
        return b && getComputedStyle(b).color;
      };
      const main = "rgb(232, 194, 126)";
      return [color(read) === main && "read", color(close) === main && "close", color(send) === main && "send"].filter(Boolean).join("+");
    },
    [READ, CLOSE, SEND],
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
      check(engine, "no flag: the read button is as always", (await page.locator(READ).textContent()) === "読んだと伝えて閉じる");
      check(engine, "no flag: the read button has the main look", (await mainLook(page)) === "read", await mainLook(page));
      await typeNote(page, "待って");
      check(engine, "no flag, written: only sending has the main look", (await mainLook(page)) === "send", await mainLook(page));
      await shoot(page, "none-written");
      await typeNote(page, "");
      check(engine, "no flag, taken away: the read button has it again", (await mainLook(page)) === "read", await mainLook(page));
      await shoot(page, "none");
      await ctx.close();
    }
    {
      const { ctx, page, sent } = await open(browser, "ready");
      const said = await notices(page);
      check(engine, "ready: said before the report", said.length === 1 && said[0].includes("『報告とセッションを閉じる』"), JSON.stringify(said));
      check(engine, "ready: the press and the read button", (await page.locator(CLOSE).isEnabled()) && (await page.locator(READ).isEnabled()));
      check(engine, "ready: each says what it closes", (await page.locator(READ).textContent()).includes("報告だけ") && (await page.locator(CLOSE).textContent()) === "報告とセッションを閉じる");
      check(engine, "ready: the pane goes too, said under them", (await note(page)).includes("ペインも閉じます"), await note(page));
      await shoot(page, "ready");
      const sideTop = () => page.$eval(".report-read", (r) => r.getBoundingClientRect().height);
      const height = await sideTop();
      const lefts = () => page.$$eval(".report-read-buttons button", (bs) => bs.map((b) => b.getBoundingClientRect().left).join());
      const places = await lefts();
      check(engine, "ready: closing the session has the main look", (await mainLook(page)) === "close", await mainLook(page));
      await typeNote(page, "待って");
      check(engine, "written: only sending has the main look", (await mainLook(page)) === "send", await mainLook(page));
      check(engine, "written: one line under them", (await page.$$eval(".report-read p", (ps) => ps.length)) === 1);
      check(engine, "written: the buttons keep their places", (await lefts()) === places, `${places} → ${await lefts()}`);
      check(engine, "written: the press goes, with why", (await page.locator(CLOSE).isDisabled()) && (await note(page)).includes("書いた内容を消して"), await note(page));
      check(engine, "written: described by why", (await page.locator(CLOSE).getAttribute("aria-describedby")) !== null);
      check(engine, "written: the read button stays", await page.locator(READ).isEnabled());
      check(engine, "written: the band says what brings the press back", (await notices(page)).join().includes("書いた内容を消すと"), (await notices(page)).join());
      check(engine, "written: nothing moves", (await sideTop()) === height, `${height} → ${await sideTop()}`);
      await shoot(page, "written");
      await typeNote(page, "");
      check(engine, "taken away: the press comes back", await page.locator(CLOSE).isEnabled());
      check(engine, "taken away: the band as before", (await notices(page)).join() === said.join(), (await notices(page)).join());
      const part = page.locator(".report-markdown p").first();
      await part.scrollIntoViewIfNeeded();
      const words = await part.boundingBox();
      await page.mouse.move(words.x + 2, words.y + 10);
      await page.mouse.down();
      await page.mouse.move(words.x + 160, words.y + 10, { steps: 6 });
      await page.mouse.up();
      await page.fill(".report-selection-box textarea", "ここは？");
      await page.waitForTimeout(100);
      check(engine, "a comment on a part: the press goes, with why", (await page.locator(CLOSE).isDisabled()) && (await note(page)).includes("書いた内容を消して"), await note(page));
      await page.fill(".report-selection-box textarea", "");
      await page.waitForTimeout(100);
      check(engine, "the comment taken away: the press comes back", await page.locator(CLOSE).isEnabled());
      await page.keyboard.press("Escape");
      await live(page, { closable: "moved-on" });
      await page.waitForTimeout(100);
      const moved = await notices(page);
      check(engine, "moved on while open: no press, and it says so", (await page.locator(CLOSE).count()) === 0 && moved.length === 1 && moved[0].includes("まだ閉じないで") && moved[0].includes("終了リクエスト"), JSON.stringify(moved));
      check(engine, "moved on: the read button closes only the report", (await page.locator(READ).textContent()).includes("報告だけ"));
      await shoot(page, "moved-on");
      check(engine, "nothing was sent", sent.length === 0);
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "checking");
      check(engine, "checking: the press waits, with why", (await page.locator(CLOSE).isDisabled()) && (await note(page)) !== "", await note(page));
      check(engine, "checking: neither has the main look", (await mainLook(page)) === "", await mainLook(page));
      await shoot(page, "checking");
      await typeNote(page, "待って");
      check(engine, "checking, written: to wait too", (await note(page)).includes("作業が終わるのを待って"), await note(page));
      await shoot(page, "checking-written");
      await typeNote(page, "");
      await live(page, { closable: "ready" });
      await page.waitForTimeout(100);
      check(engine, "then ready: pressable", await page.locator(CLOSE).isEnabled());
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "by-hand");
      const said = await notices(page);
      check(engine, "by hand: says where to close it, no press", said[0]?.includes("ターミナルで閉じて") && (await page.locator(CLOSE).count()) === 0, JSON.stringify(said));
      await shoot(page, "by-hand");
      await typeNote(page, "待って");
      check(engine, "by hand, written: to wait for the answer first", (await page.locator(".report-read-written").textContent()).includes("返事を確かめてから"));
      await shoot(page, "by-hand-written");
      await typeNote(page, "");
      await live(page, { withdrawn: true, sessionClosed: true });
      await page.waitForTimeout(100);
      const closed = await notices(page);
      check(engine, "closed by hand: one line, not that nobody waits", closed.length === 1 && closed[0].startsWith("このセッションは閉じられました。"), JSON.stringify(closed));
      check(engine, "closed by hand: the report is still read", (await page.locator(".report-markdown h1").count()) === 1 && (await page.locator(".report-read").count()) === 0);
      const left = await page.$$eval(".report-side button, .report-side h2", (els) => els.map((el) => el.textContent));
      check(engine, "closed by hand: only closing is left at the side", left.join() === "閉じる", left.join());
      await shoot(page, "session-closed");
      await ctx.close();
    }
    for (const [state, words] of [["permission-ask", "Tomarigi にターミナルの操作を許可する"], ["permission-refused", "システム設定を開く"]]) {
      const { ctx, page } = await open(browser, state);
      check(engine, `${state}: its button and why`, (await page.locator(CLOSE).textContent()) === words && (await note(page)).includes("許可") && (await note(page)).includes("オートメーション") === (state === "permission-refused"));
      check(engine, `${state}: its button has the main look`, (await mainLook(page)) === "close", await mainLook(page));
      await shoot(page, state);
      await typeNote(page, "待って");
      check(engine, `${state}, written: one line, about what is written`, (await page.$$eval(".report-read p", (ps) => ps.length)) === 1 && (await note(page)).includes("書いた内容を消してから"), await note(page));
      await shoot(page, `${state}-written`);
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
      const { ctx, page } = await open(browser, "ready", { list: "closable,closable,closable", viewport: { width: 1000, height: 2400 } });
      const rows = () => page.locator(".report-list-row").count();
      const before = await rows();
      await page.click(CLOSE);
      // Where the next report's press comes to lie, pressed again and again
      const box = await page.locator(CLOSE).boundingBox();
      for (let i = 0; i < 10; i++) {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForTimeout(100);
      }
      await page.waitForTimeout(800);
      check(engine, "pressed again and again: only one session closed", before - (await rows()) === 1, `${before} → ${await rows()}`);
      await page.waitForTimeout(300);
      check(engine, "then the next report's press works", await page.locator(CLOSE).isEnabled());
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
    {
      const { ctx, page } = await open(browser, "ready", { extra: "&mockCloseFails=1", viewport: { width: 420, height: 640 } });
      // Pressed with the line under the buttons behind the band at the window's bottom
      await page.locator(CLOSE).evaluate((b) => b.scrollIntoView({ block: "nearest" }));
      await page.click(CLOSE);
      await page.waitForTimeout(1000);
      const [line, band] = await page.$$eval(`${NOTE}, .report-compose`, (els) => els.map((el) => el.getBoundingClientRect().toJSON()));
      check(engine, "narrow, didn't close: the line comes out from under the band", line.bottom <= band.top, `${line.bottom} <= ${band.top}`);
      if (OUT) await page.screenshot({ path: join(OUT, `${engine}-narrow-failed.png`) });
      await ctx.close();
    }
    // English, whose words are longer: for the eye, and nothing wider than its place
    for (const [state, width] of [["ready", 1000], ["checking", 1000], ["by-hand", 1000], ["moved-on", 1000], ["permission-ask", 1000], ["permission-refused", 1000], ["closed", 1000], ["failed", 1000], ["written", 1000], ["ready", 420], ["failed", 420]]) {
      const failed = state === "failed";
      const { ctx, page } = await open(browser, failed || state === "written" ? "ready" : state, { locale: "en-US", extra: failed ? "&mockCloseFails=1" : "", viewport: { width, height: 760 } });
      if (state === "written") await typeNote(page, "wait");
      if (failed) {
        await page.click(CLOSE);
        await page.waitForTimeout(900);
      }
      const over = await page.$$eval(".report-read *, .report-notice", (els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline").length);
      check(engine, `English ${state} ${width}: nothing wider than its place`, over === 0, String(over));
      await shoot(page, `en-${state}-${width}`);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}
process.exit(check.failed ? 1 : 0);
