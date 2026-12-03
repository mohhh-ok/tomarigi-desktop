// Checks that a comment's text stays marked in the report and that the mark and the comment lead to each other
// (docs/design/reports.md R6), in the report window's mock. Headless, from a dev-flavoured `vite build`
// (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-marks-check.mjs
// Env: ENGINES (default chromium,webkit). Prints one line per check and exits 1 when any fails
import { launch, mockPath, routeMock } from "./mock-browser.mjs";

const DIST = process.env.DIST;
if (!DIST) throw new Error("DIST=<a NODE_ENV=development vite build --outDir directory> is required");
const ORIGIN = "http://tomarigi.report-marks";
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");

let failed = 0;
const check = (engine, what, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "OK" : "NG"} ${engine}: ${what}${detail ? ` (${detail})` : ""}`);
};
const inView = (page, selector) =>
  page.locator(selector).first().evaluate((e) => {
    const r = e.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });

for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    const ctx = await browser.newContext({ viewport: { width: 760, height: 400 }, locale: "ja-JP" });
    const page = await ctx.newPage();
    await routeMock(page, ORIGIN, DIST);
    await page.goto(`${ORIGIN}${mockPath("view=report&mockReport=draft")}`);
    await page.waitForSelector(".report-comment");

    const marked = await page.$$eval("mark.report-mark", (ms) => ms.map((m) => [m.dataset.comment, m.textContent]));
    check(engine, "each comment's text is marked", JSON.stringify(marked) === JSON.stringify([["c1", "2.4 s"], ["c2", "keep the "], ["c2", "tail cache"], ["c2", " warm across polls"]]), JSON.stringify(marked));

    await page.click('mark.report-mark[data-comment="c1"]');
    await page.waitForTimeout(600);
    check(engine, "clicking a mark shows its comment", await page.locator('.report-comment.active[data-comment="c1"]').count() === 1);
    check(engine, "and marks it as shown", await page.locator('mark.report-mark.active[data-comment="c1"]').count() === 1);

    await page.click('.report-comment[data-comment="c2"] .report-quote');
    await page.waitForTimeout(800);
    check(engine, "clicking a comment's quote shows its text, scrolled into view", await inView(page, 'mark.report-mark[data-comment="c2"]'));
    check(engine, "and moves the shown one", (await page.locator("mark.report-mark.active").evaluateAll((ms) => [...new Set(ms.map((m) => m.dataset.comment))])).join() === "c2");

    // A selection across a table's cells, commented, is marked cell by cell
    await page.evaluate(() => {
      const cells = document.querySelectorAll(".report-markdown tbody td");
      const range = document.createRange();
      range.setStart(cells[0].firstChild, 0);
      range.setEnd(cells[1].firstChild, cells[1].firstChild.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    const cell = await page.locator(".report-markdown tbody td").nth(1).boundingBox();
    await page.mouse.move(cell.x + 4, cell.y + 4);
    await page.mouse.up();
    // The box opens by the selection with the caret in its field; the comment is kept once something is written
    await page.waitForSelector(".report-selection-box");
    await page.keyboard.type("x");
    await page.keyboard.press("Enter");
    const across = await page.$$eval("mark.report-mark.active", (ms) => ms.map((m) => [m.closest("td")?.cellIndex, m.textContent]));
    check(engine, "a selection across table cells is marked in each cell", JSON.stringify(across) === JSON.stringify([[0, "cold"], [1, "2.4 s"]]), JSON.stringify(across));
    const rowKept = await page.$eval(".report-markdown tbody tr", (tr) => tr.children.length);
    check(engine, "the table keeps its cells", rowKept === 3, String(rowKept));
    await ctx.close();

    // Deleting a comment can be undone once, until the next change (R9)
    const del = await browser.newContext({ viewport: { width: 760, height: 680 }, locale: "ja-JP" });
    const dp = await del.newPage();
    await routeMock(dp, ORIGIN, DIST);
    await dp.goto(`${ORIGIN}${mockPath("view=report&mockReport=draft")}`);
    await dp.waitForSelector(".report-comment");
    const ids = () => dp.$$eval(".report-comment", (cs) => cs.map((c) => c.dataset.comment).join());
    await dp.click('.report-comment[data-comment="c1"] .report-comment-delete');
    check(engine, "deleting a comment leaves an undo where it was", (await dp.locator(".report-comments > li").first().getAttribute("class")) === "report-comment-deleted" && (await ids()) === "c2");
    await dp.click(".report-comment-deleted button");
    check(engine, "undo puts it back, marked again", (await ids()) === "c1,c2" && (await dp.locator('mark.report-mark[data-comment="c1"]').count()) === 1);
    await dp.click('.report-comment[data-comment="c1"] .report-comment-delete');
    await dp.fill(".report-note textarea", "a change");
    check(engine, "the next change takes the undo away", (await dp.locator(".report-comment-deleted").count()) === 0);
    await del.close();

    // The note's block (the note, its attachments, the line and Send to AI) stays at the bottom with the button right
    // under the note (R6): stuck under the side list's comments when wide, a band at the window's bottom when narrow
    const wide = await browser.newContext({ viewport: { width: 760, height: 680 }, locale: "ja-JP" });
    const wp = await wide.newPage();
    await routeMock(wp, ORIGIN, DIST);
    await wp.goto(`${ORIGIN}${mockPath("view=report&mockReport=many")}`);
    await wp.waitForSelector(".report-comment");
    for (const end of ["top", "end"]) {
      await wp.locator(".report-side").evaluate((e, at) => (e.scrollTop = at === "top" ? 0 : e.scrollHeight), end);
      await wp.waitForTimeout(200);
      const note = await wp.locator(".report-note textarea").boundingBox();
      const send = await wp.locator(".report-primary").boundingBox();
      check(
        engine,
        `wide, many comments, side list at its ${end}: the note and Send to AI are in view, the button right under the note`,
        note !== null && send !== null && send.y + send.height <= 680 && note.y >= 0 && send.y > note.y + note.height && send.y - (note.y + note.height) < 160,
        JSON.stringify({ note, send }),
      );
    }
    const lastComment = await wp.locator(".report-comment").last().boundingBox();
    const compose = await wp.locator(".report-compose").boundingBox();
    check(engine, "wide, scrolled to the end: the last comment is above the note's block", lastComment !== null && compose !== null && lastComment.y + lastComment.height <= compose.y + 1, `${lastComment?.y + lastComment?.height} <= ${compose?.y}`);
    await wide.close();

    const narrow = await browser.newContext({ viewport: { width: 480, height: 640 }, locale: "ja-JP" });
    const np = await narrow.newPage();
    await routeMock(np, ORIGIN, DIST);
    await np.goto(`${ORIGIN}${mockPath("view=report&mockReport=draft")}`);
    await np.waitForSelector(".report-comment");
    const band = await np.locator(".report-compose").boundingBox();
    check(engine, "narrow: the note and Send to AI are in view at the start", band !== null && band.y + band.height <= 641 && (await inView(np, ".report-primary")) && (await inView(np, ".report-note textarea")), JSON.stringify(band));
    await np.locator(".report-columns").evaluate((e) => (e.scrollTop = e.scrollHeight));
    await np.waitForTimeout(200);
    const last = await np.locator(".report-comment").last().boundingBox();
    check(engine, "narrow: scrolled to the end, the last comment is above the band", last !== null && band !== null && last.y + last.height <= band.y, `${last?.y + last?.height} <= ${band?.y}`);
    await narrow.close();
  } finally {
    await browser.close();
  }
}
if (failed) process.exit(1);
