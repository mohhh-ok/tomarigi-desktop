// Checks the buttons the agent puts in a report (docs/design/reports.md "Buttons the agent puts in a report (R25)") in
// the report window's mock (`mockReport=buttons`, `buttons-withdrawn`). Headless, from a dev-flavoured `vite build`
// (tools/README.md "report-window-shot.mjs"):
//   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-buttons-check.mjs
// Env: ENGINES (default chromium,webkit). Prints one line per check and exits 1 when any fails
import { launch, mockPath, mockSite, routeMock, selectText } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-buttons", { dev: true });
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");

let failed = 0;
const check = (engine, what, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "OK" : "NG"} ${engine}: ${what}${detail ? ` (${detail})` : ""}`);
};
const button = (n) => `.report-button[data-button="${n}"]`;
const pressed = (page, n) => page.locator(button(n)).getAttribute("aria-pressed");
const cards = (page) =>
  page.$$eval(".report-comment", (cs) =>
    cs.map((c) => ({ sign: !!c.querySelector(".report-comment-from-button"), text: c.querySelector(".report-comment-text, .report-comment-input")?.value ?? c.querySelector(".report-comment-text")?.textContent })),
  );

// The three kinds' colours (R25): each button's words over its background, and its border, over the ground under it,
// by the WCAG formula. The ground is the nearest ancestor with an opaque background; a translucent tint is blended on it
async function checkContrast(engine, page, when) {
  const rows = await page.$$eval(".report-button", (bs) => {
    const rgba = (s) => {
      const m = s.match(/rgba?\(([^)]+)\)/);
      if (!m) return [0, 0, 0, 0];
      const [r, g, b, a = "1"] = m[1].split(/[ ,/]+/).filter(Boolean);
      return [Number(r), Number(g), Number(b), Number(a)];
    };
    const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3]));
    const lum = (rgb) =>
      rgb
        .map((c) => c / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    return bs.map((b) => {
      let el = b.parentElement;
      let ground = [24, 24, 30];
      while (el) {
        const c = rgba(getComputedStyle(el).backgroundColor);
        if (c[3] === 1) {
          ground = c.slice(0, 3);
          break;
        }
        el = el.parentElement;
      }
      const s = getComputedStyle(b);
      const face = over(rgba(s.backgroundColor), ground);
      return { n: b.dataset.button, kind: b.dataset.kind, words: ratio(over(rgba(s.color), face), face), edge: ratio(over(rgba(s.borderTopColor), ground), ground) };
    });
  });
  const low = rows.filter((r) => r.words < 4.5 || r.edge < 3);
  const fmt = (r) => `${r.n} ${r.kind} words ${r.words.toFixed(2)} border ${r.edge.toFixed(2)}`;
  check(engine, `${when}: each button's words at least 4.5:1 and border 3:1 on its ground`, low.length === 0, (low.length ? low : rows).map(fmt).join("; "));
}

for (const engine of ENGINES) {
  const browser = await launch(engine);
  try {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 760 }, locale: "ja-JP" });
    const page = await ctx.newPage();
    const sent = [];
    page.on("console", async (m) => {
      if (m.text().startsWith("[mock] report sent")) sent.push(await m.args()[1]?.jsonValue());
    });
    await routeMock(page, ORIGIN, DIST);
    await page.goto(`${ORIGIN}${mockPath("view=report&mockReport=buttons")}`);
    await page.waitForSelector(".report-button");

    const words = await page.$$eval(".report-button", (bs) => bs.map((b) => [b.tagName, b.closest("p, li, td, th, h1, h2, h3, blockquote")?.tagName, b.textContent]));
    check(engine, "a button in a paragraph, list items, cells, a quote and a heading", JSON.stringify(words.map((w) => w[1])) === JSON.stringify(["P", "P", "LI", "LI", "TD", "TD", "P", "H2", "P", "P"]), JSON.stringify(words));
    const kinds = await page.$$eval(".report-button", (bs) => bs.map((b) => b.dataset.kind));
    check(engine, "each button's kind as written, a mistyped one other", JSON.stringify(kinds) === JSON.stringify(["go", "no", "other", "other", "other", "no", "go", "go", "other", "other"]), JSON.stringify(kinds));
    check(engine, "the kinds' braces don't show", !(await page.locator(".report-markdown").textContent()).match(/\{\.(go|no|other|yes)\}/));
    await checkContrast(engine, page, "not pressed");
    const code = await page.$$eval(".report-markdown code", (cs) => cs.map((c) => c.textContent.trim()));
    check(engine, "the syntax in code is text", code.includes(":button[はい]") && code.includes(":button[コードの中は文字のまま]"), JSON.stringify(code));
    check(engine, "an escaped one is text", (await page.locator(".report-markdown").textContent()).includes(":button[エスケープしたものも文字のまま]"));
    check(engine, "the how-to line mentions buttons", (await page.locator(".report-select-hint").first().textContent()).includes("ボタン"));

    // Press: a comment with its words on the part, marked, the button pressed
    await page.click(button(0));
    await page.waitForTimeout(300);
    check(engine, "pressing makes a card with its words and the sign", JSON.stringify(await cards(page)) === JSON.stringify([{ sign: true, text: "進めて" }]), JSON.stringify(await cards(page)));
    check(engine, "the button shows pressed", (await pressed(page, 0)) === "true");
    const mark = await page.$$eval("mark.report-mark", (ms) => ms.map((m) => m.textContent).join(""));
    check(engine, "its part is marked", mark.includes("この進め方でよいですか？"), mark);
    // Again: taken away, unpressed
    await page.click(button(0));
    await page.waitForTimeout(300);
    check(engine, "pressing again takes it away", (await cards(page)).length === 0 && (await pressed(page, 0)) === "false");
    // Undo brings it back pressed
    await page.click(".report-comment-deleted button");
    await page.waitForTimeout(300);
    check(engine, "undo brings it back pressed", (await cards(page)).length === 1 && (await pressed(page, 0)) === "true");

    // Edited: stays pressed, and a press shows it rather than deleting it
    await page.click(".report-comment .report-comment-text");
    await page.locator(".report-comment-input").fill("進めて。ただし夕方に");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    check(engine, "editing keeps it pressed", (await pressed(page, 0)) === "true");
    await page.click(button(0));
    await page.waitForTimeout(300);
    check(engine, "a press on an edited one keeps it and shows it", (await cards(page)).length === 1 && (await page.locator(".report-comment.active").count()) === 1);
    // Deleting the card unpresses it
    await page.click(".report-comment .report-comment-delete");
    await page.waitForTimeout(300);
    check(engine, "deleting the card unpresses it", (await pressed(page, 0)) === "false");

    // Several in one place, and keys: Tab to a button, Enter, then Space on the next
    await page.locator(button(2)).focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    await page.locator(button(3)).focus();
    await page.keyboard.press("Space");
    await page.waitForTimeout(300);
    check(engine, "Enter and Space press a focused button", (await pressed(page, 2)) === "true" && (await pressed(page, 3)) === "true");
    const tabbable = await page.evaluate(() => {
      document.querySelector(".report-button[data-button='4']").focus();
      return document.activeElement?.dataset.button;
    });
    check(engine, "a button takes the focus", tabbable === "4");

    // A box by a selection open: pressing a button closes it, keeping what is written
    await selectText(page, ".report-markdown tbody td", { nth: 0, chars: [0, 2] });
    await page.waitForSelector(".report-selection-box");
    await page.keyboard.type("理由も書く");
    await page.click(button(4));
    await page.waitForTimeout(400);
    const afterBox = await cards(page);
    check(engine, "pressing with the box open closes it and keeps its text", (await page.locator(".report-selection-box").count()) === 0 && afterBox.some((c) => c.text === "理由も書く" && !c.sign) && afterBox.some((c) => c.text === "確認した" && c.sign), JSON.stringify(afterBox));

    // ⌘F finds a button's words
    await page.locator(".report-markdown h1").click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
    await page.waitForSelector(".report-search-field");
    await page.locator(".report-search-field").fill("問題ない");
    await page.waitForTimeout(300);
    const count = (await page.locator(".report-search").count()) ? await page.locator(".report-search").textContent() : "no search bar";
    check(engine, "⌘F finds a button's words", count.includes("1 / 1"), count);
    await page.keyboard.press("Escape");

    // A no pressed too, so a go (2), a no (1) and others (3, 4) are pressed: their pressed colours measured, then sent
    await page.click(button(1));
    await page.waitForTimeout(300);
    await page.mouse.move(0, 0);
    await checkContrast(engine, page, "go, no and other pressed");

    // Send: each button's comment has `button` and its lines, and the same fields whatever its kind
    await page.locator(".report-send-buttons .report-primary").click();
    await page.waitForTimeout(500);
    const result = sent.at(-1);
    const fromButtons = result?.comments.filter((c) => c.button) ?? [];
    check(
      engine,
      "the result has `button` and the lines",
      fromButtons.length === 4 && fromButtons.every((c) => c.comment === c.button && c.startLine && c.heading),
      JSON.stringify(result?.comments),
    );
    const fields = new Set(fromButtons.map((c) => Object.keys(c).sort().join(",")));
    check(engine, "a go, a no and an other give the same fields, no kind", fields.size === 1 && ![...fields][0].includes("kind"), [...fields].join(" | "));
    check(engine, "a typed comment has no `button`", result?.comments.some((c) => c.comment === "理由も書く" && !("button" in c)));

    // Withdrawn: shown, the pressed one pressed, none pressable
    await page.goto(`${ORIGIN}${mockPath("view=report&mockReport=buttons-withdrawn")}`);
    await page.waitForSelector(".report-button");
    const states = await page.$$eval(".report-button", (bs) => bs.map((b) => [b.disabled, b.getAttribute("aria-pressed")]));
    check(engine, "withdrawn: every button disabled, the kept one pressed", states.every(([d]) => d) && states[0][1] === "true" && states.slice(1).every(([, p]) => p === "false"), JSON.stringify(states));
  } finally {
    await browser.close();
  }
}
process.exit(failed ? 1 : 0);
