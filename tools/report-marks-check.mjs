// Checks that a comment's text stays marked in the report and that the mark and the comment lead to each other
// (docs/design/reports.md R6), in the report window's mock. Headless, from a dev-flavoured `vite build`
// (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-marks-check.mjs
// Env: ENGINES (default chromium,webkit). Prints one line per check and exits 1 when any fails
import { launch, mockPath, routeMock, selectText } from "./mock-browser.mjs";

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

    // The box by a selection (R6): opens with the caret in it, not over the selected text; Esc or a press outside keeps
    // nothing when empty and the comment when written; Copy copies the selected text, new lines kept. A list item is
    // selected as a drag would and the mouse let go on it (headless WebKit selects no word on a double click at all)
    {
      const bx = await browser.newContext({ viewport: { width: 760, height: 680 }, locale: "ja-JP" });
      const bp = await bx.newPage();
      await routeMock(bp, ORIGIN, DIST);
      await bp.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => void (window.__copied = text) } });
      });
      await bp.goto(`${ORIGIN}${mockPath("view=report&mockReport=sample")}`);
      await bp.waitForSelector(".report-markdown h1");
      const listed = () => bp.locator(".report-comment").count();
      const focused = () => bp.evaluate(() => !!document.activeElement?.closest(".report-selection-box"));
      const selectItem = async (n) => {
        await selectText(bp, ".report-markdown li", { nth: n });
        await bp.waitForSelector(".report-selection-box");
      };
      await selectItem(0);
      check(engine, "selecting opens the box, with the caret in it", (await bp.locator(".report-selection-box").count()) === 1 && (await focused()));
      const sel = await bp.$eval(".report-markdown li", (li) => li.getBoundingClientRect());
      const box = await bp.locator(".report-selection-box").boundingBox();
      check(engine, "the box doesn't cover the selected text", box.y >= sel.bottom || box.y + box.height <= sel.top, `${box.y} vs ${sel.top}-${sel.bottom}`);
      const cb = await bp.locator(".report-copy-by-selection").boundingBox();
      const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      check(
        engine,
        "Copy is beside the selected text and doesn't overlap the box",
        !overlaps(cb, box) && cb.y + cb.height / 2 > sel.top && cb.y + cb.height / 2 < sel.bottom && (cb.x >= sel.left || cb.x + cb.width <= sel.left),
        JSON.stringify({ cb, box }),
      );
      await bp.click(".report-copy-by-selection");
      const copied = await bp.evaluate(() => window.__copied);
      check(engine, "Copy copies the selected text", typeof copied === "string" && copied.length > 0, JSON.stringify(copied));
      check(engine, "Copy says it copied, and the box stays open", /コピーしました/.test(await bp.locator(".report-copy-by-selection").innerText()) && (await bp.locator(".report-selection-box").count()) === 1);
      await bp.keyboard.press("Escape");
      check(engine, "Esc on an empty box closes it and keeps nothing", (await bp.locator(".report-selection-box").count()) === 0 && (await listed()) === 0);
      await selectItem(1);
      await bp.keyboard.type("x");
      await bp.mouse.click(5, 5);
      await bp.waitForTimeout(100);
      check(engine, "a press outside a written box closes it and keeps the comment", (await bp.locator(".report-selection-box").count()) === 0 && (await listed()) === 1);
      await selectItem(2);
      await bp.mouse.click(5, 5);
      await bp.waitForTimeout(100);
      check(engine, "a press outside an empty box keeps nothing", (await listed()) === 1);
      // Each letter puts the comment in the draft again and its text is marked again, the text nodes rewritten under the
      // selection: the box and Copy stay where they were, then too as the field grows a line
      await selectText(bp, ".report-markdown p", { chars: [2, 14] });
      await bp.waitForSelector(".report-selection-box");
      const tops = () =>
        bp.evaluate(() =>
          [".report-selection-box", ".report-copy-by-selection"]
            .flatMap((s) => {
              const r = document.querySelector(s).getBoundingClientRect();
              return [Math.round(r.top), Math.round(r.left)];
            })
            .join(),
        );
      const opened = await tops();
      const pad0 = await bp.locator(".report-selection-box").boundingBox();
      await bp.keyboard.type("x");
      await bp.waitForTimeout(100);
      const typed = await tops();
      // The field shows two lines before it grows
      for (const more of ["y", "z"]) {
        await bp.keyboard.press("Shift+Enter");
        await bp.keyboard.type(more);
      }
      await bp.waitForTimeout(100);
      const grown = await tops();
      const tall = await bp.locator(".report-selection-box").boundingBox();
      check(engine, "the first letter and the field growing move neither the box nor Copy", opened === typed && typed === grown && tall.height > pad0.height, `${opened} / ${typed} / ${grown}, ${pad0.height} → ${tall.height}`);
      // Esc closes the box wherever in the window the focus is, as after a press on the box's padding
      const pad = await bp.locator(".report-selection-box").boundingBox();
      await bp.mouse.click(pad.x + 2, pad.y + 2);
      await bp.keyboard.press("Escape");
      check(engine, "Esc after a press on the box's padding closes it", (await bp.locator(".report-selection-box").count()) === 0);
      await bx.close();
    }
    // Narrow, a comment confirmed in the box leaves the page where it is: the text just commented on stays in view
    {
      const nx = await browser.newContext({ viewport: { width: 480, height: 640 }, locale: "ja-JP" });
      const np = await nx.newPage();
      await routeMock(np, ORIGIN, DIST);
      await np.goto(`${ORIGIN}${mockPath("view=report&mockReport=sample")}`);
      await np.waitForSelector(".report-markdown td");
      await selectText(np, ".report-markdown td");
      await np.waitForSelector(".report-selection-box");
      await np.keyboard.type("x");
      await np.keyboard.press("Enter");
      await np.waitForTimeout(600);
      const seen = await np.locator("mark.report-mark.active").first().evaluate((m) => {
        const r = m.getBoundingClientRect();
        const band = document.querySelector(".report-compose").getBoundingClientRect().top;
        return r.top >= 0 && r.bottom <= band;
      });
      check(engine, "narrow: after Enter in the box, the text just commented on is still in view", seen);
      await nx.close();
    }

    // A browser that refuses the Clipboard API (it asks for permission first) still copies, through a field
    {
      const rx = await browser.newContext({ viewport: { width: 760, height: 680 }, locale: "ja-JP" });
      const rp = await rx.newPage();
      await routeMock(rp, ORIGIN, DIST);
      await rp.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async () => Promise.reject(new DOMException("refused", "NotAllowedError")) },
        });
      });
      await rp.goto(`${ORIGIN}${mockPath("view=report&mockReport=sample")}`);
      await rp.waitForSelector(".report-markdown li");
      await selectText(rp, ".report-markdown li");
      await rp.click(".report-copy-by-selection");
      const said = await rp.locator(".report-selection-box .report-note-keys").getAttribute("class");
      const label = await rp.locator(".report-copy-by-selection").innerText();
      check(engine, "Copy refused by the Clipboard API copies through a field, or says it couldn't", /report-box-copy-failed/.test(said ?? "") || /コピーしました/.test(label), `${said} / ${label}`);
      await rx.close();
    }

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
