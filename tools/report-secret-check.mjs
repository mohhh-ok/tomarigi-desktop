// Checks a report's secret fields in the mock (docs/design/reports.md "Secret fields (#85)", "The page"), in Chromium and
// WebKit: entering, pasting, Show, Enter, saving, each way of sending with something entered, a save that fails, rows
// switched, closing, and that nothing a field draws or holds is in a quote, the search, the draft or the console.
// Prints a line per check, exits 1 when one fails. Env: DIST (a NODE_ENV=development build), PLAYWRIGHT, OUT (shots)
import { launch, lineCheck, mockSite, openMock, recordSent, selectText } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-secret", { dev: true });
const { OUT } = process.env;
const LOCALE = process.env.SHOT_LANG === "en" ? "en-US" : "ja-JP";
const SECRET = "made-up-value-1";
const check = lineCheck();

const pasteIn = (field, text, picture) =>
  field.evaluate((el, [text, picture]) => {
    el.focus();
    const clipboardData = new DataTransfer();
    if (text) clipboardData.setData("text/plain", text);
    if (picture) clipboardData.items.add(new File(["x"], "key.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, [text, picture]);

async function checkIn(engine) {
  const browser = await launch(engine);
  const ok = (what, good, detail) => check(engine, what, good, detail);

  const open = async (query, viewport = { width: 1100, height: 900 }) => {
    const sent = [];
    const { ctx, page, logs } = await openMock(browser, {
      origin: ORIGIN, dist: DIST, query: `view=report&${query}`, viewport, scale: 2, locale: LOCALE, wait: ".report-secret-box", before: recordSent(sent),
    });
    page.setDefaultTimeout(4000);
    const box = (n) => page.locator(".report-secret-box").nth(n);
    const input = (n) => box(n).locator("input");
    return {
      page, logs, sent, box, input,
      save: (n) => box(n).locator(".report-primary"),
      send: () => page.locator(".report-send-buttons .report-primary"),
      dialog: page.locator(".report-dialog"),
      paste: (n, text, picture = false) => pasteIn(input(n), text, picture),
      shot: (name) => OUT && page.screenshot({ path: `${OUT}/${LOCALE.slice(0, 2)}-${engine}-${name}.png` }),
      // A save that begins after `hold` ends after `release` (mock-secrets.ts)
      tell: (what) => page.evaluate((what) => window.dispatchEvent(new Event(`mock-secret-${what}`)), what),
      quiet: () => !logs.some((l) => l.includes(SECRET)) && !JSON.stringify(sent).includes(SECRET),
      close: () => ctx.close(),
    };
  };
  const until = async (what, is) => {
    for (let i = 0; i < 40; i++) {
      if (await is()) return ok(what, true);
      await new Promise((r) => setTimeout(r, 50));
    }
    ok(what, false);
  };

  const scenes = [];
  scenes.push(async () => {
    const w = await open("mockList=secrets,secrets");
    ok("nothing entered: no send, no save", (await w.send().isDisabled()) && (await w.save(0).isDisabled()));
    await w.input(0).click();
    await w.page.keyboard.type(SECRET);
    ok("typed, and hidden", (await w.input(0).inputValue()) === SECRET && (await w.input(0).getAttribute("type")) === "password");
    await w.box(0).locator(".report-secondary").click();
    ok("Show shows it", (await w.input(0).getAttribute("type")) === "text");
    await w.shot("entered");
    ok("typing opens no comment box", (await w.page.locator(".report-selection-box").count()) === 0);
    ok("the row says something is written", (await w.page.locator(".report-list-state.writing").count()) === 1);
    await w.page.locator(".report-list-row").nth(1).click();
    ok("the other report's field is empty", (await w.input(0).inputValue()) === "");
    await w.page.locator(".report-list-row").nth(0).click();
    ok("back, it is still there and hidden", (await w.input(0).inputValue()) === SECRET && (await w.input(0).getAttribute("type")) === "password");

    await w.input(0).press("Enter");
    await until("Enter saves, and the field empties", async () => (await w.box(0).locator(".report-secret-saved").count()) === 1 && (await w.input(0).inputValue()) === "");
    ok("saved alone can be sent", await w.send().isEnabled());
    ok("the row says nothing is unsent", (await w.page.locator(".report-list-state.writing").count()) === 0);
    await w.shot("saved");

    await w.paste(1, "two\nlines");
    ok("a line break in the middle is refused", (await w.input(1).inputValue()) === "" && (await w.box(1).locator(".report-secret-why").count()) === 1);
    await w.paste(1, `${SECRET}\r\n`);
    ok("one at the end goes", (await w.input(1).inputValue()) === SECRET && (await w.box(1).locator(".report-secret-why").count()) === 0);

    await w.page.keyboard.press("Meta+f");
    await w.page.locator(".report-search-field").fill("MAIL_API_KEY");
    await w.page.waitForTimeout(150);
    ok("the search finds nothing a field draws", (await w.page.evaluate(() => CSS.highlights.get("report-search-current")?.size ?? 0)) === 0);
    await w.page.locator(".report-search-field").press("Escape");

    await w.send().click();
    await w.dialog.waitFor();
    ok("a value to replace is asked about, with its key", (await w.dialog.innerText()).includes("MAIL_API_KEY") && w.sent.length === 0);
    await w.shot("replace");
    await w.page.keyboard.press("Escape");
    ok("Escape goes back with it still entered", (await w.dialog.count()) === 0 && (await w.input(1).inputValue()) === SECRET);
    await w.page.locator(".report-note textarea").press("Enter");
    await w.dialog.locator(".report-primary").click();
    await until("Enter in the note asks too; agreed, it is saved and sent", () => w.sent.length === 1);
    ok("the secret is not in what is sent or in the console", w.quiet());
    await w.close();
  });

  for (const [how, press] of [
    ["the read button", (w) => w.page.locator(".report-read-button").click()],
    ["the close request", (w) => w.page.locator(".report-close-request").click()],
    ["the close dialog's send", async (w) => {
      await w.page.locator(".report-list-row-close").first().click();
      await w.dialog.waitFor();
      await w.shot("close");
      await w.dialog.locator(".report-primary").click();
    }],
  ]) scenes.push(async () => {
    const w = await open("mockList=secrets,sample");
    await w.input(0).fill(SECRET);
    await press(w);
    await until(`${how} saves what is entered, then sends`, () => w.sent.length === 1);
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets,sample");
    const attached = () => w.logs.filter((l) => l.startsWith("[mock] attach")).length;
    await w.paste(0, "", true);
    await w.paste(0, SECRET, true);
    await w.page.waitForTimeout(100);
    ok("a picture pasted in a field is no attachment, and the text beside it goes in", attached() === 0 && (await w.input(0).inputValue()) === SECRET);
    await pasteIn(w.page.locator(".report-note textarea"), "", true);
    await until("one pasted in the note is", () => attached() === 1);
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets-odd,sample", { width: 1100, height: 700 });
    await w.input(1).fill(SECRET);
    await w.send().click();
    await until("a failed save stops the send and says so", async () => (await w.page.locator(".report-not-sent").count()) === 1);
    ok("nothing sent, the value kept", w.sent.length === 0 && (await w.input(1).inputValue()) === SECRET);
    await w.page.waitForTimeout(600);
    await w.shot("not-sent");
    await w.page.locator(".report-read-button").click();
    await until("stopped by the read button, it says so there", async () =>
      (await w.page.locator(".report-read .report-not-sent").count()) === 1 && (await w.page.locator(".report-not-sent").count()) === 1);
    await w.input(1).fill("");
    await until("emptied, the line goes", async () => (await w.page.locator(".report-not-sent").count()) === 0);
    await w.input(2).fill(SECRET);
    await w.save(2).click();
    await until("a changed file is not written, and the button replaces now", async () => (await w.box(2).locator(".report-secret-why").count()) === 1);
    await w.shot("changed");
    await w.save(2).click();
    await until("pressed again, it is saved", async () => (await w.box(2).locator(".report-secret-saved").count()) === 1);
    await w.input(0).fill(`it's "${SECRET}`);
    const why = await w.box(0).locator(".report-secret-why").innerText();
    ok("a value with no form names the characters, not the value", why.includes('"') && !why.includes(SECRET) && (await w.save(0).isDisabled()));
    ok("fields that can't be used have nothing to enter in", (await w.box(3).locator("input").count()) === 0);
    await w.shot("odd");
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets,sample");
    await selectText(w.page, ".report-secret-label");
    await w.page.locator(".report-selection-box textarea").fill("a comment on the label");
    await w.page.keyboard.press("Enter");
    await w.input(0).fill(SECRET);
    await w.save(0).click();
    await until("a field still works after its label is marked", async () => (await w.box(0).locator(".report-secret-saved").count()) === 1);
    await w.page.evaluate(() => {
      const labels = document.querySelectorAll(".report-secret-label");
      const range = document.createRange();
      range.setStartBefore(labels[0]);
      range.setEndAfter(labels[1]);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      document.querySelectorAll(".report-secret-box")[0].dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await w.page.locator(".report-selection-box textarea").fill("across a field");
    await w.page.keyboard.press("Enter");
    await w.send().click();
    await until("sent", () => w.sent.length === 1);
    const quotes = w.sent[0].comments.map((c) => c.quote);
    const labels = await w.sent[0].comments.length;
    ok("quotes have the labels and nothing a field draws", labels === 2 && quotes.every((q) => !/PAYMENT_SECRET_KEY|\.env/.test(q)), quotes.join(" / "));
    ok("its lines are found", w.sent[0].comments.every((c) => c.startLine === 5), JSON.stringify(w.sent[0].comments.map((c) => [c.startLine, c.endLine])));
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets,sample");
    await w.input(0).fill(SECRET);
    await w.tell("moved");
    await w.send().click();
    await until("a file that moved since it was shown stops the send, and the new place is shown", async () =>
      (await w.page.locator(".report-not-sent").count()) === 1 && (await w.box(0).innerText()).includes("/elsewhere/"));
    ok("nothing saved or sent there", w.sent.length === 0 && (await w.input(0).inputValue()) === SECRET);
    await w.send().click();
    await until("pressed again, it is sent", () => w.sent.length === 1);
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets,secrets");
    const other = w.page.locator(".report-list-row").nth(1);
    const back = w.page.locator(".report-list-row").nth(0);
    const unsent = () => w.page.locator(".report-list-state.writing").count();
    await w.input(0).fill(SECRET);
    await w.save(0).click();
    await other.click();
    await until("a save that ends while another report is shown takes the mark off its row", async () => (await unsent()) === 0);
    await back.click();
    ok("shown again, it says it was saved", (await w.box(0).locator(".report-secret-saved").count()) === 1);
    await w.input(1).fill(SECRET);
    await w.input(0).fill(SECRET);
    await w.tell("hold");
    await w.save(0).click();
    await w.send().click();
    await other.click();
    await w.tell("release");
    await w.page.waitForTimeout(400);
    ok("a question about a report not shown waits for it", (await w.dialog.count()) === 0 && w.sent.length === 0);
    await back.click();
    await until("shown again, it asks", async () => (await w.dialog.count()) === 1);
    await w.dialog.locator(".report-primary").click();
    await until("agreed, it is sent", () => w.sent.length === 1);
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets,sample");
    await w.input(0).fill(SECRET);
    await w.tell("hold");
    await w.save(0).click();
    await w.send().click();
    await w.page.waitForTimeout(400);
    ok("sent while a field is being saved, it waits", w.sent.length === 0);
    await w.tell("release");
    await until("sent while a field is being saved: it goes once that is done", () => w.sent.length === 1);
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets,sample");
    const gone = () => w.page.evaluate(() => window.dispatchEvent(new Event("mock-withdrawn")));
    await w.input(1).fill(SECRET);
    await w.input(0).fill(SECRET);
    await w.tell("hold");
    await w.save(0).click();
    await w.send().click();
    await gone();
    await w.tell("release");
    await w.page.waitForTimeout(500);
    ok("no longer waited for while it is being sent, nothing asks to send it", (await w.dialog.count()) === 0);
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets-withdrawn,sample");
    await w.input(0).fill(SECRET);
    await w.save(0).click();
    await until("no longer waited for, it can still be saved", async () => (await w.box(0).locator(".report-secret-saved").count()) === 1);
    await w.page.locator(".report-actions .report-primary").click();
    await until("Copy all says both were saved, not the value", () => w.logs.some((l) => l.includes("MAIL_API_KEY") && l.includes("PAYMENT_SECRET_KEY")) && w.quiet());
    await w.page.locator(".report-list-row-close").first().click();
    await w.dialog.waitFor();
    await w.shot("withdrawn-close");
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets,secrets");
    await w.input(0).fill(SECRET);
    await w.page.keyboard.press("Meta+Shift+w");
    await w.dialog.waitFor();
    await w.shot("close-all");
    ok("closing every report says one loses something", (await w.dialog.innerText()).includes("1"));
    await w.close();
  });

  for (const [how, press] of [
    ["the report", async (w) => {
      await w.page.keyboard.press("Meta+w");
      await w.dialog.locator(".report-secondary").nth(1).click();
    }],
    ["every report", async (w) => {
      await w.page.keyboard.press("Meta+Shift+w");
      await w.dialog.locator(".report-close-all-do").click();
    }],
  ]) scenes.push(async () => {
    const w = await open("mockList=secrets,sample");
    const closed = () => w.logs.some((l) => l.startsWith("[mock] report closed") || l.startsWith("[mock] close all"));
    await w.tell("hold");
    await w.input(0).fill(SECRET);
    await w.save(0).click();
    await press(w);
    await w.page.waitForTimeout(400);
    ok(`${how} isn't closed while a field is being saved`, !closed());
    await w.tell("release");
    await until(`${how} closes once that is done`, closed);
    await w.close();
  });

  // At the end: the page is shorter until the fields are drawn. At the top in a low window: only the field would move it
  for (const [height, place] of [[700, 1e6], [160, 0]]) scenes.push(async () => {
    const w = await open("mockList=secrets-odd,sample", { width: 1100, height });
    const body = w.page.locator(".report-body");
    const top = () => body.evaluate((el) => el.scrollTop);
    await w.input(1).fill(SECRET);
    await w.send().click();
    await until("a send stopped by a field", async () => (await w.page.locator(".report-not-sent").count()) === 1);
    await w.page.waitForTimeout(700);
    await body.evaluate((el, place) => el.scrollTo(0, place), place);
    await w.page.waitForTimeout(100);
    const read = await top();
    await w.page.locator(".report-list-row").nth(1).click();
    await w.page.locator(".report-list-row").nth(0).click();
    await w.page.waitForTimeout(800);
    ok(`${height} high, shown again, it is where it was read, not at the field`, read > 0 === place > 0 && Math.abs((await top()) - read) < 2, `${read} ${await top()}`);
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets-odd,sample", { width: 1100, height: 400 });
    const body = w.page.locator(".report-body");
    await w.input(1).fill(SECRET);
    await w.tell("hold");
    await w.send().click();
    await body.evaluate((el) => el.scrollTo(0, 1e6));
    await w.page.waitForTimeout(100);
    await w.page.locator(".report-list-row").nth(1).click();
    await w.tell("release");
    await w.page.waitForTimeout(400);
    await w.page.locator(".report-list-row").nth(0).click();
    await w.page.waitForTimeout(1200);
    ok("a send stopped while another report was shown: shown again, it goes to the field", await w.input(1).evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    }));
    await w.close();
  });

  // One of the titles is long with no place to break it; low, the words scroll and the buttons stay
  for (const viewport of [{ width: 420, height: 720 }, { width: 1100, height: 900 }, { width: 420, height: 320 }]) scenes.push(async () => {
    const size = `${viewport.width}x${viewport.height}`;
    const long = `${"long title ".repeat(12)}${"x".repeat(120)}`;
    const w = await open(`mockList=secrets-withdrawn,secrets-withdrawn,secrets,secrets-withdrawn,sample&mockShown=3&mockTitle=${encodeURIComponent(long)}`, viewport);
    await w.input(0).fill(SECRET);
    await w.save(0).click();
    await w.box(0).locator(".report-secret-saved").waitFor();
    await w.page.keyboard.press("Meta+Shift+w");
    await w.dialog.waitFor();
    const groups = await w.dialog.locator(".report-dialog-reports").evaluateAll((all) => all.map((ul) => ul.children.length));
    ok(`${size}: closing every report names those whose agent is told and those whose isn't`, groups.join() === "1,3", groups.join());
    const out = await w.dialog.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const text = el.querySelector(".report-dialog-text");
      const wide = [...el.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > box.right).length;
      const buttons = [...el.querySelectorAll("button")].every((b) => b.getBoundingClientRect().bottom <= box.bottom);
      return { inWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, wide, sideways: text.scrollWidth > text.clientWidth, buttons };
    });
    ok(`${size}: nothing runs out of the dialog or the window`, out.inWindow && !out.wide && !out.sideways && out.buttons, JSON.stringify(out));
    await w.shot(`close-all-both-${size}`);
    await w.close();
  });

  scenes.push(async () => {
    const w = await open("mockList=secrets-odd,sample", { width: 420, height: 720 });
    const over = await w.page.evaluate(() => [...document.querySelectorAll(".report-secret-box *")].filter((el) => el.getBoundingClientRect().right > innerWidth).length);
    ok("narrow, nothing runs out sideways", over === 0);
    await w.input(0).fill("a$b");
    await w.shot("narrow");
    await w.input(1).fill(SECRET);
    await w.save(1).click();
    const hidden = () => w.box(1).locator(".report-secret-why").evaluate((el) => el.getBoundingClientRect().bottom > document.querySelector(".report-compose").getBoundingClientRect().top);
    await until("narrow, why a save failed is above the band", async () => (await w.box(1).locator(".report-secret-why").count()) === 1 && !(await hidden()));
    await w.shot("narrow-failed");
    await w.close();
  });
  // Each in a context of its own, so side by side
  await Promise.all(scenes.map((scene) => scene().catch((e) => ok("a scene ran to its end", false, String(e).slice(0, 300)))));
  await browser.close();
}
await Promise.all((process.env.ENGINES ?? "chromium,webkit").split(",").map(checkIn));
process.exit(check.failed ? 1 : 0);
