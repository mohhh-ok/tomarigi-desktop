// Checks the read button at the end of every report (docs/design/reports.md "The read button at the end of every report
// (R26)") in the report window's mock. Headless, from a dev-flavoured `vite build` (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-read-check.mjs
// Env: ENGINES (default chromium,webkit). Prints one line per check and exits 1 when any fails
import { launch, mockSite, openMock } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-read", { dev: true });
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");

let failed = 0;
const check = (engine, what, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "OK" : "NG"} ${engine}: ${what}${detail ? ` (${detail})` : ""}`);
};
const READ = ".report-read-button";
const lineShown = (page) =>
  page.$eval(".report-read-written", (p) => getComputedStyle(p).visibility === "visible" && p.dataset.shown === "true");

// The mock's page with the sent results it logs
async function open(browser, query, viewport = { width: 1000, height: 760 }) {
  const sent = [];
  const { ctx, page } = await openMock(browser, {
    origin: ORIGIN,
    dist: DIST,
    query: `view=report&${query}`,
    viewport,
    wait: ".report-markdown h1",
    settle: 200,
    before: (p) =>
      p.on("console", async (m) => {
        if (m.text().startsWith("[mock] report sent")) sent.push(await m.args()[1]?.jsonValue());
      }),
  });
  return { ctx, page, sent };
}

for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    // Nothing written: after the report's last part, outside the article, pressable, no line; sends read with nothing
    {
      const { ctx, page, sent } = await open(browser, "mockReport=read");
      const place = await page.$eval(READ, (b) => {
        const article = document.querySelector(".report-markdown");
        const last = article.lastElementChild;
        return {
          outside: !article.contains(b),
          after: !!(last.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING),
          below: b.getBoundingClientRect().top >= last.getBoundingClientRect().bottom,
        };
      });
      check(engine, "after the report's last part, outside the article", place.outside && place.after && place.below, JSON.stringify(place));
      check(engine, "its words", (await page.locator(READ).textContent()) === "読んだと伝えて閉じる");
      check(engine, "pressable with nothing written", !(await page.locator(READ).isDisabled()));
      check(engine, "no line while nothing is written", !(await lineShown(page)));
      check(engine, "not described by the hidden line", (await page.locator(READ).getAttribute("aria-describedby")) === null);
      // ⌘F (R20) searches the article only
      await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
      await page.keyboard.type("読んだと伝えて");
      await page.waitForTimeout(300);
      const found = (await page.locator(".report-search").count()) ? await page.locator(".report-search").textContent() : "no search bar";
      check(engine, "⌘F doesn't find its words", !found.includes("1 /"), found);
      await page.keyboard.press("Escape");
      // Reached by Tab and pressed by Enter
      await page.locator(READ).focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
      const r = sent.at(-1);
      check(engine, "Enter on it sends status sent, read true, no comments", r?.status === "sent" && r?.read === true && r?.comments.length === 0 && !("closeRequest" in r), JSON.stringify(r));
      await ctx.close();
    }

    // Written: an R25 button's comment, then the note, then an attachment each shows the line; taken away, it goes
    {
      const { ctx, page, sent } = await open(browser, "mockReport=read");
      await page.click('.report-button[data-button="0"]');
      await page.waitForTimeout(200);
      check(engine, "a button's comment shows the line", await lineShown(page));
      check(engine, "the button is described by the line", (await page.locator(READ).getAttribute("aria-describedby")) === "report-read-written");
      await page.click('.report-button[data-button="0"]');
      await page.waitForTimeout(200);
      check(engine, "taken away, the line goes", !(await lineShown(page)));
      await page.fill(".report-note-field textarea", "明日でよいです");
      await page.waitForTimeout(200);
      check(engine, "the note shows the line", await lineShown(page));
      await page.click('.report-button[data-button="1"]');
      await page.waitForTimeout(200);
      await page.click(READ);
      await page.waitForTimeout(300);
      const r = sent.at(-1);
      check(engine, "the press sends the comment and the note with read", r?.read === true && r?.note === "明日でよいです" && r?.comments.some((c) => c.button === "待って"), JSON.stringify(r));
      await ctx.close();
    }
    {
      const { ctx, page } = await open(browser, "mockReport=attachments-one");
      check(engine, "an attachment shows the line", await lineShown(page));
      await ctx.close();
    }

    // An older agent's 「よんだ」 is an ordinary R25 button, beside the app's
    {
      const { ctx, page, sent } = await open(browser, "mockReport=read-old");
      const old = await page.$$eval(".report-markdown .report-button", (bs) => bs.map((b) => b.textContent));
      check(engine, "the older 「よんだ」 is an R25 button in the report", old.at(-1) === "よんだ", JSON.stringify(old));
      check(engine, "the app's button is there too", (await page.locator(READ).count()) === 1);
      await page.click(`.report-button[data-button="${old.length - 1}"]`);
      await page.waitForTimeout(200);
      check(engine, "pressing the older one adds a comment, sends nothing", sent.length === 0 && (await page.locator(".report-comment").count()) === 1);
      await ctx.close();
    }

    // Withdrawn reports have none
    for (const kind of ["withdrawn", "buttons-withdrawn", "images-withdrawn", "attachments-withdrawn"]) {
      const { ctx, page } = await open(browser, `mockReport=${kind}`);
      check(engine, `${kind}: no read button`, (await page.locator(READ).count()) === 0);
      await ctx.close();
    }

    // In the list of reports (R21) the shown report has it
    {
      const { ctx, page } = await open(browser, "mockList=read,sample");
      check(engine, "with the list: the shown report has it", (await page.locator(READ).count()) === 1);
      await ctx.close();
    }

    // Narrow: between the report and the comments
    {
      const { ctx, page } = await open(browser, "mockReport=read", { width: 480, height: 640 });
      const order = await page.evaluate(() => {
        const top = (s) => document.querySelector(s).getBoundingClientRect().top;
        return [top(".report-markdown"), top(".report-read"), top(".report-side")];
      });
      check(engine, "narrow: under the report, above the comments", order[0] < order[1] && order[1] < order[2], JSON.stringify(order));
      const fits = await page.$eval(READ, (b) => b.getBoundingClientRect().right <= document.documentElement.clientWidth);
      check(engine, "narrow: the button fits the width", fits);
      // The comments under it don't move when the line comes (its room is kept)
      const sideTop = () => page.$eval(".report-side", (s) => s.getBoundingClientRect().top + document.querySelector(".report-columns").scrollTop);
      const before = await sideTop();
      await page.click('.report-button[data-button="0"]');
      await page.waitForTimeout(200);
      const after = await sideTop();
      check(engine, "narrow: the line comes without moving the comments", (await lineShown(page)) && Math.abs(before - after) < 1, `${before} → ${after}`);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}
process.exit(failed ? 1 : 0);
