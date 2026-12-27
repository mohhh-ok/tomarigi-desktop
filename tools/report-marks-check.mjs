// Checks that a comment's text stays marked in the report and that the mark and the comment lead to each other
// (docs/design/reports.md R6), in the report window's mock. Headless, from a dev-flavoured `vite build`
// (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-marks-check.mjs
// Env: ENGINES (default chromium,webkit). Prints one line per check and exits 1 when any fails
import { launch, lineCheck, mockPath, mockSite, openMock, recordSent, routeMock, selectText } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-marks", { dev: true });
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");

const open = (browser, mockReport, viewport, wait, before) =>
  openMock(browser, { origin: ORIGIN, dist: DIST, query: `view=report&mockReport=${mockReport}`, viewport, wait, settle: 0, before });

const check = lineCheck();
const inView = (page, selector) =>
  page.locator(selector).first().evaluate((e) => {
    const r = e.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });

for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    const { ctx, page } = await open(browser, "draft", { width: 760, height: 400 }, ".report-comment");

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
      const { ctx: bx, page: bp } = await open(browser, "sample", { width: 760, height: 680 }, ".report-markdown h1", (p) =>
        p.addInitScript(() => {
          Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => void (window.__copied = text) } });
        }),
      );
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
      // A code block's own Copy button: there without a selection, copies the code alone, opens no box
      const code = bp.locator(".report-code").first();
      const inCode = await code.locator("pre").evaluate((pre) => pre.textContent.replace(/\n$/, ""));
      await code.locator(".report-code-copy").click();
      await bp.waitForTimeout(100);
      check(engine, "a code block's Copy copies its code", (await bp.evaluate(() => window.__copied)) === inCode && inCode.length > 0, inCode);
      check(
        engine,
        "a code block's Copy says it copied, and opens no box",
        (await code.locator(".report-code-copy").getAttribute("aria-label")) === "コピーしました" && (await bp.locator(".report-selection-box").count()) === 0,
      );
      check(engine, "a code block's Copy isn't in the report's text", !(await bp.locator(".report-markdown").evaluate((a) => a.textContent.includes("コピー"))));
      // Code longer than its block, all of it selected: Copy is in sight wherever the block is scrolled to
      const codeText = await code.locator("code").evaluate((c) => c.textContent);
      for (const [name, lastLine, scrolled] of [["a long line", "", 0], ["a long line, scrolled to its end", "", 1e5], ["a short last line, scrolled past", "\nend()", 1e5]]) {
        await code.locator("pre").evaluate(
          (pre, [lastLine, scrolled]) => {
            pre.querySelector("code").textContent = "const value = call(argument); ".repeat(12) + lastLine;
            pre.scrollIntoView({ block: "center" });
            pre.scrollLeft = scrolled;
            const range = document.createRange();
            range.selectNodeContents(pre.querySelector("code"));
            getSelection().removeAllRanges();
            getSelection().addRange(range);
            pre.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          },
          [lastLine, scrolled],
        );
        await bp.waitForSelector(".report-selection-box");
        const seen = await bp.locator(".report-copy-by-selection").evaluate((b) => {
          const r = b.getBoundingClientRect();
          const corners = [r.left + 5, r.right - 5].flatMap((x) => [r.top + 5, r.bottom - 5].map((y) => [x, y]));
          return { ok: corners.every(([x, y]) => b.contains(document.elementFromPoint(x, y))), rect: [r.left, r.top, r.right, r.bottom].map(Math.round) };
        });
        check(engine, `Copy is in sight by code wider than its block: ${name}`, seen.ok, JSON.stringify(seen.rect));
        await bp.keyboard.press("Escape");
      }
      await code.locator("pre").evaluate((pre, text) => {
        pre.querySelector("code").textContent = text;
        pre.scrollLeft = 0;
        pre.closest(".report-body").scrollTop = 0;
      }, codeText);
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
      const { ctx: nx, page: np } = await open(browser, "sample", { width: 480, height: 640 }, ".report-markdown td");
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
      const { ctx: rx, page: rp } = await open(browser, "sample", { width: 760, height: 680 }, ".report-markdown li", (p) =>
        p.addInitScript(() => {
          Object.defineProperty(navigator, "clipboard", {
            value: { writeText: async () => Promise.reject(new DOMException("refused", "NotAllowedError")) },
          });
        }),
      );
      await selectText(rp, ".report-markdown li");
      await rp.click(".report-copy-by-selection");
      const said = await rp.locator(".report-selection-box .report-note-keys").getAttribute("class");
      const label = await rp.locator(".report-copy-by-selection").innerText();
      check(engine, "Copy refused by the Clipboard API copies through a field, or says it couldn't", /report-box-copy-failed/.test(said ?? "") || /コピーしました/.test(label), `${said} / ${label}`);
      await rx.close();
    }

    // A plain URL is a link (R13, issue #46): a click opens it; a press on it and a drag selects its text, as a drag
    // started outside it does, and the comment goes with the URL as its quote and its line
    {
      const ux = await browser.newContext({ viewport: { width: 760, height: 680 }, locale: "ja-JP" });
      const up = await ux.newPage();
      await routeMock(up, ORIGIN, DIST);
      const opened = [];
      const sent = [];
      up.on("console", (m) => {
        if (m.text().startsWith("[mock] open ")) opened.push(m.text().slice("[mock] open ".length));
      });
      recordSent(sent)(up);
      const url = "https://example.com/runs/48";
      const link = `.report-markdown a[href="${url}"]`;
      const load = async () => {
        await up.goto(`${ORIGIN}${mockPath("view=report&mockReport=sample")}`);
        await up.waitForSelector(link);
        return up.locator(link).boundingBox();
      };
      const drag = async (from, to, y) => {
        await up.mouse.move(from, y);
        await up.mouse.down();
        await up.mouse.move(to, y, { steps: 10 });
        await up.mouse.up();
      };
      // The box takes the caret, so what was selected is read from the quote the comment is sent with
      const commentAndSend = async () => {
        await up.waitForSelector(".report-selection-box", { timeout: 2000 }).catch(() => {});
        if (!(await up.locator(".report-selection-box").count())) return undefined;
        await up.keyboard.type("x");
        await up.keyboard.press("Enter");
        const mark = await up.$$eval("mark.report-mark", (ms) => ms.map((m) => [m.textContent, !!m.closest("a")]));
        sent.length = 0;
        await up.click(".report-primary");
        await up.waitForTimeout(300);
        return { mark, comment: sent.at(-1)?.comments?.[0] };
      };
      const want = (got) => got?.comment?.quote === url && got.comment.startLine === 17 && got.comment.endLine === 17 && JSON.stringify(got.mark) === JSON.stringify([[url, true]]);

      let b = await load();
      check(engine, "a plain URL is a link with its own href", (await up.locator(link).innerText()) === url);
      await up.click(link);
      await up.waitForTimeout(100);
      check(engine, "a click on it opens it", opened.join() === url, opened.join());
      opened.length = 0;
      const y = b.y + b.height / 2;
      await up.mouse.move(b.x + 20, y);
      await up.mouse.down();
      await up.mouse.move(b.x + 22, y);
      await up.mouse.up();
      await up.waitForTimeout(100);
      check(engine, "a press moved less than the drag threshold still opens it", opened.join() === url, opened.join());
      opened.length = 0;

      await drag(b.x + 1, b.x + b.width - 1, y);
      const onLink = await commentAndSend();
      check(engine, "a drag started on the link selects its text, opens nothing, and the comment goes with it", want(onLink) && opened.length === 0, JSON.stringify({ onLink, opened }));

      b = await load();
      await drag(b.x + b.width + 1, b.x + 1, b.y + b.height / 2);
      const fromOutside = await commentAndSend();
      check(engine, "a drag started outside it does the same", want(fromOutside) && opened.length === 0, JSON.stringify({ fromOutside, opened }));

      b = await load();
      const code = await up.locator('.report-markdown a[href="https://example.com/runs/48/raw"] > code').count();
      check(engine, "inline code that is one URL is a link around the code", code === 1);
      opened.length = 0;
      const kana = "https://example.com/posts/55と56の比較/";
      const kanaLink = up.locator(".report-markdown a", { hasText: "/posts/" });
      const kanaText = await kanaLink.innerText();
      await kanaLink.click();
      await up.waitForTimeout(100);
      check(engine, "a line that is one URL with hiragana in its path opens it whole", kanaText === kana && opened.join() === encodeURI(kana), `${kanaText} / ${opened.join()}`);
      await ux.close();
    }

    // Deleting a comment can be undone once, until the next change (R9)
    const { ctx: del, page: dp } = await open(browser, "draft", { width: 760, height: 680 }, ".report-comment");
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
    const { ctx: wide, page: wp } = await open(browser, "many", { width: 760, height: 680 }, ".report-comment");
    for (const end of ["top", "end"]) {
      await wp.locator(".report-side").evaluate((e, at) => (e.scrollTop = at === "top" ? 0 : e.scrollHeight), end);
      await wp.waitForTimeout(200);
      const note = await wp.locator(".report-note textarea").boundingBox();
      const send = await wp.locator(".report-primary").boundingBox();
      // "Right under the note": no comment shows between them, only the note's own block (its lines, attach button and
      // the close request's line, whose length changes with the locale). Read at points down the gap, at the note's left
      // edge and centre, so a comment card scrolled out from under the block would be what is found there
      const between = await wp.evaluate(
        ([n, s]) => {
          const xs = [n.x + 4, n.x + n.width / 2];
          const found = [];
          for (let y = n.y + n.height + 1; y < s.y; y += 8)
            for (const x of xs) {
              const el = document.elementFromPoint(x, y);
              if (!el?.closest(".report-compose")) found.push(`${Math.round(x)},${Math.round(y)} ${el?.className ?? "nothing"}`);
            }
          return found;
        },
        [note, send],
      );
      check(
        engine,
        `wide, many comments, side list at its ${end}: the note and Send to AI are in view, the button right under the note`,
        note !== null && send !== null && send.y + send.height <= 680 && note.y >= 0 && send.y > note.y + note.height && between.length === 0,
        JSON.stringify({ note, send, between: between.slice(0, 3) }),
      );
    }
    const lastComment = await wp.locator(".report-comment").last().boundingBox();
    const compose = await wp.locator(".report-compose").boundingBox();
    check(engine, "wide, scrolled to the end: the last comment is above the note's block", lastComment !== null && compose !== null && lastComment.y + lastComment.height <= compose.y + 1, `${lastComment?.y + lastComment?.height} <= ${compose?.y}`);
    await wide.close();

    const { ctx: narrow, page: np } = await open(browser, "draft", { width: 480, height: 640 }, ".report-comment");
    const band = await np.locator(".report-compose").boundingBox();
    check(engine, "narrow: the note and Send to AI are in view at the start", band !== null && band.y + band.height <= 641 && (await inView(np, ".report-primary")) && (await inView(np, ".report-note textarea")), JSON.stringify(band));
    const jump = await np.locator(".report-comments-jump").innerText();
    await np.click(".report-comments-jump");
    await np.waitForTimeout(300);
    const first = await np.locator(".report-comment").first().boundingBox();
    check(engine, "narrow: the button with the count brings the first comment above the band", /2$/.test(jump.trim()) && first !== null && band !== null && first.y >= 0 && first.y < band.y, `${jump} ${first?.y} < ${band?.y}`);
    await np.locator(".report-columns").evaluate((e) => (e.scrollTop = e.scrollHeight));
    await np.waitForTimeout(200);
    const last = await np.locator(".report-comment").last().boundingBox();
    check(engine, "narrow: scrolled to the end, the last comment is above the band", last !== null && band !== null && last.y + last.height <= band.y, `${last?.y + last?.height} <= ${band?.y}`);
    await narrow.close();
  } finally {
    await browser.close();
  }
}
if (check.failed) process.exit(1);
