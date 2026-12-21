// Checks closing one report from its row and every report from the window (docs/design/reports.md "Closing one report
// from its row, and every report from the window (R24)") in the mock, in Chromium and WebKit. ⌘ is Meta: the mock runs
// on a Mac. Headless, from a dev-flavoured `vite build` (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-row-close-check.mjs
// Env: ENGINES (default chromium,webkit). Exits 1 when any check fails
import { checkTable, launch, mockSite, openMock } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-row-close", { dev: true });
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");

const table = checkTable();
const { rows, check, step } = table;

const open = (browser, query, viewport = { width: 1200, height: 720 }) =>
  openMock(browser, { origin: ORIGIN, dist: DIST, query: `view=report&${query}`, viewport });

const shownId = (page) => page.evaluate(() => document.querySelector(".report-list-item.current")?.dataset.report ?? "");
const rowIds = (page) => page.evaluate(() => [...document.querySelectorAll(".report-list-item")].map((li) => li.dataset.report).join(","));
const dialogTitle = (page) => page.evaluate(() => document.querySelector(".report-dialog-title")?.textContent ?? "");
const closeOf = (page, id) => page.locator(`.report-list-item[data-report="${id}"] .report-list-row-close`);
const closedLogs = (logs) => logs.filter((l) => l.startsWith("[mock] report closed") || l.startsWith("[mock] close all") || l === "[mock] window closed");
const settle = (page) => page.waitForTimeout(250);

// sample (shown, nothing written), images (nothing), draft (written), images-withdrawn (withdrawn, nothing), withdrawn
// (withdrawn, written)
const FIVE = "mockList=sample,images,draft,images-withdrawn,withdrawn";

async function rowsClose(browser, engine) {
  const { ctx, page, logs } = await open(browser, FIVE);
  await step(engine, "rows", async () => {
    check(engine, "every row has a close button", 5, await page.locator(".report-list-row-close").count());
    const visible = await page.evaluate(() =>
      [...document.querySelectorAll(".report-list-row-close")].every((b) => getComputedStyle(b).opacity === "1" && b.getBoundingClientRect().width >= 28),
    );
    check(engine, "seen without hovering, at least 28 px", true, visible);

    // A note being written in the report shown, with the focus in it
    await page.locator(".report-note-field textarea").fill("書きかけのメモ");
    await page.locator(".report-note-field textarea").focus();
    await closeOf(page, "mock-2").click();
    await settle(page);
    check(engine, "a row not shown with nothing written: only it ends", "[mock] report closed mock-2", closedLogs(logs).join(" / "));
    check(engine, "the report shown stays", "mock-1", await shownId(page));
    check(engine, "what is written in it stays", "書きかけのメモ", await page.locator(".report-note-field textarea").inputValue());
    check(engine, "the notice says it closed", true, (await page.locator(".report-ended").textContent()).includes("閉じました"));
    check(engine, "its row is gone", "mock-1,mock-3,mock-4,mock-5", await rowIds(page));

    await closeOf(page, "mock-4").click();
    await settle(page);
    check(engine, "a withdrawn row with nothing written ends at once", true, closedLogs(logs).includes("[mock] report closed mock-4"));
    check(engine, "the report shown still stays", "mock-1", await shownId(page));

    logs.length = 0;
    await closeOf(page, "mock-3").click();
    await settle(page);
    check(engine, "a written row is shown first", "mock-3", await shownId(page));
    check(engine, "and R8's dialog asks", "閉じる前にコメントを送りますか？", await dialogTitle(page));
    check(engine, "the focus starts on 書き続ける", "書き続ける", await page.evaluate(() => document.activeElement?.textContent ?? ""));
    // While it asks: another row's close button, ⌘W and ⇧⌘W do nothing
    const box = await closeOf(page, "mock-1").boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.press("Meta+w");
    await page.keyboard.press("Meta+Shift+w");
    await settle(page);
    check(engine, "while it asks, the other rows and the keys end nothing", "", closedLogs(logs).join(" / "));
    check(engine, "while it asks, the window's dialog doesn't open", 1, await page.locator(".report-dialog").count());
    await page.keyboard.press("Escape");
    await settle(page);
    check(engine, "Esc keeps writing", "0 mock-3", `${await page.locator(".report-dialog").count()} ${await shownId(page)}`);

    await closeOf(page, "mock-5").click();
    await settle(page);
    check(engine, "a withdrawn row with something written is shown", "mock-5", await shownId(page));
    check(engine, "and asked about before it is lost", "書いた内容を消して閉じますか？", await dialogTitle(page));
    check(engine, "its focus starts on 開いたままにする", "開いたままにする", await page.evaluate(() => document.activeElement?.textContent ?? ""));
    check(engine, "R9's copy is behind it", 1, await page.locator(".report-actions .report-primary").count());
    await page.locator(".report-dialog-actions button", { hasText: "消して閉じる" }).click();
    await settle(page);
    check(engine, "消して閉じる ends it", true, closedLogs(logs).includes("[mock] report closed mock-5"));
    check(engine, "the next row is shown", "mock-3", await shownId(page));

    logs.length = 0;
    await page.locator(".report-note-field textarea").focus();
    await page.keyboard.press("Meta+w");
    await settle(page);
    check(engine, "⌘W on a written report asks R8's dialog", "閉じる前にコメントを送りますか？", await dialogTitle(page));
    await page.keyboard.press("Escape");
    await settle(page);
    check(engine, "⌘W then Esc ended nothing", "", closedLogs(logs).join(" / "));
    // mock-1 was left with a note written in it: the window saw it, so its button asks too, though its draft was never
    // saved by the app
    await closeOf(page, "mock-1").click();
    await settle(page);
    check(engine, "a row left a moment ago with something written asks", "mock-1 閉じる前にコメントを送りますか？", `${await shownId(page)} ${await dialogTitle(page)}`);
    await page.locator(".report-dialog-actions button", { hasText: "捨てて閉じる" }).click();
    await settle(page);
    check(engine, "捨てて閉じる ends it", "[mock] report closed mock-1", closedLogs(logs).join(" / "));
  });
  await ctx.close();
}

async function inARow(browser, engine) {
  const { ctx, page, logs } = await open(browser, "mockList=sample,images,images-withdrawn");
  await step(engine, "in a row", async () => {
    const box = await closeOf(page, "mock-1").boundingBox();
    for (let i = 0; i < 3; i++) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await settle(page);
    }
    check(
      engine,
      "three presses at one place end three rows, one each",
      "[mock] report closed mock-1 / [mock] report closed mock-2 / [mock] report closed mock-3 / [mock] window closed",
      closedLogs(logs).join(" / "),
    );
  });
  await ctx.close();
}

async function typingAcrossRows(browser, engine) {
  const { ctx, page } = await open(browser, "mockList=sample,draft");
  await step(engine, "typing across rows", async () => {
    const note = page.locator(".report-note-field textarea");
    const row = (n) => page.locator(`.report-list-item[data-report="mock-${n}"] .report-list-row`);
    await note.click();
    await page.keyboard.type("abc");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Meta+Shift+w");
    await page.locator(".report-close-all-do").waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.insertText("続");
    check(engine, "cancel returns to the note at its caret", "ab続c", await note.inputValue());
    await row(2).click();
    check(engine, "the caret stays out of the next note", false, await note.evaluate((f) => f === document.activeElement));
    await page.locator(".report-comment-text").first().click();
    await page.keyboard.press("Meta+a");
    await page.keyboard.insertText("コメント");
    const comment = page.locator(".report-comment-input").first();
    check(engine, "one click edits the comment", "コメント", await comment.inputValue());
    await row(1).click();
    check(engine, "first draft stays separate", "ab続c", await note.inputValue());
    await row(2).click();
    check(engine, "second draft keeps its edit", "コメント", await page.locator(".report-comment-text").first().textContent());
  });
  await ctx.close();
}

async function closeAll(browser, engine) {
  const { ctx, page, logs } = await open(browser, "mockList=sample,draft,withdrawn");
  await step(engine, "close all", async () => {
    await page.keyboard.press("Meta+Shift+w");
    await settle(page);
    check(engine, "⇧⌘W asks with the count", "この窓の報告 3 件を閉じますか？", await dialogTitle(page));
    const detail = await page.locator("#report-close-all-detail").innerText();
    check(engine, "and how many lose what is written", true, detail.includes("書きかけのある 2 件"));
    check(engine, "the focus starts on やめる", "やめる", await page.evaluate(() => document.activeElement?.textContent ?? ""));
    await page.keyboard.press("Tab");
    check(engine, "Tab goes to the button that ends them, named by what is lost", "書きかけを消してすべて閉じる", await page.evaluate(() => document.activeElement?.textContent ?? ""));
    await page.keyboard.press("Tab");
    check(engine, "and round", "やめる", await page.evaluate(() => document.activeElement?.textContent ?? ""));
    await page.keyboard.press("Meta+w");
    await settle(page);
    check(engine, "⌘W does nothing while it asks", "", closedLogs(logs).join(" / "));
    await page.keyboard.press("Escape");
    await settle(page);
    check(engine, "Esc cancels and keeps all three", "0 mock-1,mock-2,mock-3", `${await page.locator(".report-dialog").count()} ${await rowIds(page)}`);
    await page.keyboard.press("Meta+Shift+w");
    await settle(page);
    await page.locator(".report-close-all-do").click();
    await settle(page);
    check(engine, "すべて閉じる ends the three and closes the window", "[mock] close all mock-1,mock-2,mock-3 / [mock] window closed", closedLogs(logs).join(" / "));
  });
  await ctx.close();
}

async function closeAllOne(browser, engine) {
  const { ctx, page } = await open(browser, "mockList=sample&mockAsk=all");
  await step(engine, "close all, one", async () => {
    check(engine, "with one report it still asks", "この窓の報告 1 件を閉じますか？", await dialogTitle(page));
    const detail = await page.locator("#report-close-all-detail").innerText();
    check(engine, "nothing written: no line about losing it", false, detail.includes("書きかけ"));
  });
  await ctx.close();
}

async function arriving(browser, engine) {
  const { ctx, page, logs } = await open(browser, "mockList=sample,draft&mockAsk=all&mockArrive=1");
  await step(engine, "a report comes while it asks", async () => {
    await page.waitForTimeout(2300);
    await page.locator(".report-close-all-do").click();
    await settle(page);
    check(engine, "only the two counted end", "[mock] close all mock-1,mock-2", closedLogs(logs).join(" / "));
    check(engine, "the one that came stays and is shown", "mock-came mock-came", `${await rowIds(page)} ${await shownId(page)}`);
  });
  await ctx.close();
}

async function narrow(browser, engine) {
  const { ctx, page, logs } = await open(browser, "mockList=sample,images&mockListOpen=1", { width: 600, height: 640 });
  await step(engine, "the narrow window's panel", async () => {
    check(engine, "the panel's rows have close buttons", 2, await page.locator(".report-list-panel .report-list-row-close").count());
    await page.locator('.report-list-panel .report-list-item[data-report="mock-2"] .report-list-row-close').click();
    await settle(page);
    check(engine, "a row not shown ends, the panel stays open", "[mock] report closed mock-2 1", `${closedLogs(logs).join(" / ")} ${await page.locator(".report-list-panel").count()}`);
    await page.keyboard.press("Meta+Shift+w");
    await settle(page);
    check(engine, "⇧⌘W with the panel open asks", "この窓の報告 1 件を閉じますか？", await dialogTitle(page));
  });
  await ctx.close();
}

for (const engine of ENGINES) {
  const browser = await launch(engine);
  await rowsClose(browser, engine);
  await inARow(browser, engine);
  await typingAcrossRows(browser, engine);
  await closeAll(browser, engine);
  await closeAllOne(browser, engine);
  await arriving(browser, engine);
  await narrow(browser, engine);
  await browser.close();
}

console.log("| engine | check | expected | found | |\n|---|---|---|---|---|");
console.log(rows.join("\n"));
console.log(table.failed ? `${table.failed} failed` : "all passed");
process.exit(table.failed ? 1 : 0);
