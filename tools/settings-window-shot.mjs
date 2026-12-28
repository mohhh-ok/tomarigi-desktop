// Shoots every section of the settings window (docs/design/settings-window.md "Settings window") at its default and smallest size, in
// English and Japanese, for a UI check. Headless, from a `vite build` output, with no dev server or port (setup and the
// build: tools/README.md "Playwright"):
//   DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/settings-shots \
//     node tools/settings-window-shot.mjs [section ids...]
// The page is the mock's settings view (`?mock=1&view=settings&section=<id>`); outside the app the running projects
// come from the mock source and agent access is off. Each section is shot at its top and scrolled to its end (`-end`);
// the folders also with the last row's label being edited (`-editing`), the icon sets after one press of the first
// row's button (`-pressed`).
// Env: SIZES (default 760x560,560x420), LANGS (default en,ja; any browser locale, e.g. el or de)
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, mockPath, mockSite, routeMock } from "./mock-browser.mjs";
import { pasteLanguage } from "../src/lib/report-paste-text.ts";
import { claudeLine, codexHook } from "../src/lib/report-paste-lines.ts";
import { dotStatusPasteText } from "../src/lib/dot-status-paste-text.ts";
import { SETTINGS_COPIED_MS } from "../src/lib/copy-status.ts";

const { DIST, ORIGIN } = mockSite("settings-shot");
const OUT = process.env.OUT ?? "/tmp/tomarigi-desktop/settings-shots";
const SIZES = (process.env.SIZES ?? "760x560,560x420").split(",").map((s) => s.split("x").map(Number));
const LANGS = (process.env.LANGS ?? "en,ja").split(",");
const SECTIONS = ["sound", "ai", "reports", "concierge", "folders", "icons", "window", "agent", "updates"];
// `mockSkills` for each scene: Claude Code's state, Codex's (`none`: not installed)
const REPORT_SCENES = [
  ["missing", "missing,missing"],
  ["registered", "ours,ours"],
  ["registered-now", "missing,missing"],
  ["other-build", "other-build,other-checkout"],
  ["other-app", "other-app,ours"],
  ["foreign", "foreign,missing"],
  ["broken", "broken,missing"],
  ["not-installed", "missing,none"],
  ["cleared", "ours,none"],
  // R17's switch turned on
  ["auto-open", "ours,ours"],
];
mkdirSync(OUT, { recursive: true });

const only = process.argv.slice(2);
const failures = [];
const browser = await launch();
try {
  for (const lang of LANGS) {
    for (const [w, h] of SIZES) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        deviceScaleFactor: 2,
        locale: { en: "en-US", ja: "ja-JP" }[lang] ?? lang,
        // R19's Copy is read back from the clipboard (Chromium; WebKit has no such permission and isn't checked here)
        permissions: (process.env.ENGINE ?? "chromium") === "chromium" ? ["clipboard-read", "clipboard-write"] : [],
      });
      const page = await ctx.newPage();
      await routeMock(page, ORIGIN, DIST);
      for (const section of SECTIONS.filter((s) => only.length === 0 || only.includes(s))) {
        await page.goto(`${ORIGIN}${mockPath(`view=settings&section=${section}`)}`);
        await page.waitForSelector(".settings-nav-item.active", { timeout: 15000 });
        await page.waitForTimeout(300);
        const path = join(OUT, `${section}-${lang}-${w}x${h}.png`);
        await page.screenshot({ path });
        console.log(path);
        // The window scrolled to the end of the section, as far as the user can scroll
        await page.locator(".settings-content").evaluate((e) => e.scrollTo(0, e.scrollHeight));
        await page.waitForTimeout(150);
        const end = join(OUT, `${section}-${lang}-${w}x${h}-end.png`);
        await page.screenshot({ path: end });
        console.log(end);
        // The states the clarity fixes are about (docs/design/settings-window.md "Clarity of the settings window"): a label being
        // edited, with Save / Cancel; and an icon set's button after a press, its label then naming the next set
        if (section === "folders") {
          await page.locator(".settings-content").evaluate((e) => e.scrollTo(0, 0));
          await page.locator(".root-row").last().getByRole("button", { name: /^(Edit label|ラベル編集)$/ }).click();
          await page.waitForTimeout(150);
          const editing = join(OUT, `${section}-${lang}-${w}x${h}-editing.png`);
          await page.screenshot({ path: editing });
          console.log(editing);
          await page.keyboard.press("Escape");
          // The ChatGPT dot's paste text under the folders (macOS only; the browser here says Mac when the host is one):
          // shot from its heading, and the text shown is the one for the page's language
          const dot = page.locator(".dot-status-settings");
          if ((await dot.count()) > 0) {
            await dot.locator("h3").evaluate((e) => e.scrollIntoView({ block: "start" }));
            await page.waitForTimeout(150);
            const shot = join(OUT, `${section}-dot-${lang}-${w}x${h}.png`);
            await page.screenshot({ path: shot });
            console.log(shot);
            const shown = (await dot.locator(".settings-file-code code").innerText()).trim();
            if (shown !== dotStatusPasteText(lang).trim()) failures.push(`${lang} ${w}x${h}: the dot's text isn't dotStatusPasteText("${lang}")`);
          }
        }
        // Reports: each state of the skill's rows (docs/design/reports.md "Registering the skill (RB2, RB8, RB10, RB11)"), right after
        // turning it on, and after "Delete kept copies now"
        if (section === "reports") {
          for (const [scene, skills] of REPORT_SCENES) {
            await page.goto(`${ORIGIN}${mockPath(`view=settings&section=reports&mockSkills=${skills}`)}`);
            await page.waitForSelector(".report-skill-row", { timeout: 15000 });
            if (scene === "registered-now") await page.locator(".report-skill-register").first().click();
            if (scene === "cleared") await page.locator(".report-attachments-clear button").click();
            if (scene === "auto-open") await page.locator(".report-auto-open-row input").check();
            await page.waitForTimeout(200);
            const shot = join(OUT, `${section}-${scene}-${lang}-${w}x${h}.png`);
            await page.screenshot({ path: shot });
            console.log(shot);
          }
        }
        // R27 (R19): the lines to paste, checked as well as shot: one block per agent folder (a second Claude Code root
        // included) with the line for the page's language naming that folder's skill, the file it goes at the end of;
        // Copy puts Codex's lines on the clipboard and says so. A row not turned on has no line, only the note to turn
        // it on first. A failed check is printed and the tool exits 1
        if (section === "reports") {
          await page.goto(`${ORIGIN}${mockPath("view=settings&section=reports&mockSkills=missing,none,ours")}`);
          await page.waitForSelector(".report-paste", { timeout: 15000 });
          const rows = page.locator(".report-paste .report-paste-item");
          // The rows' order: ~/.claude (missing: the note naming Turn on), ~/.claude2 (ours: the line), Codex (not
          // installed: neither)
          for (const [i, wantCode, wantNote] of [[0, 0, 1], [1, 1, 0], [2, 0, 0]]) {
            const item = rows.nth(i);
            const code = await item.locator(".settings-file-code").count();
            const note = await item.locator(".report-paste-needs-register").count();
            if (code !== wantCode || note !== wantNote)
              failures.push(`${lang} ${w}x${h}: block ${i} has ${code} lines and ${note} notes, not ${wantCode} and ${wantNote}`);
          }
          // Phrase puts zero-width spaces between Japanese phrases for wrapping
          const named = (await rows.nth(0).locator(".report-paste-needs-register").innerText()).replaceAll("\u200b", "");
          if (!/Turn on|使えるようにする/.test(named)) failures.push(`${lang} ${w}x${h}: the note doesn't name the button: "${named}"`);
          if ((await page.locator('.report-paste-item.dimmed[data-agent="codex"]').count()) !== 1)
            failures.push(`${lang} ${w}x${h}: Codex, not installed, isn't dimmed`);
          await rows.first().scrollIntoViewIfNeeded();
          const needs = join(OUT, `${section}-paste-needs-register-${lang}-${w}x${h}.png`);
          await page.screenshot({ path: needs });
          console.log(needs);
          await page.goto(`${ORIGIN}${mockPath("view=settings&section=reports&mockSkills=ours,ours,ours")}`);
          await page.waitForSelector(".report-paste", { timeout: 15000 });
          const l = pasteLanguage(lang);
          const want = [
            { text: claudeLine("/Users/you/.claude/skills/tomarigi-report", l), file: "~/.claude/CLAUDE.md" },
            { text: claudeLine("/Users/you/.claude2/skills/tomarigi-report", l), file: "~/.claude2/CLAUDE.md" },
            { text: codexHook("/Users/you/.agents/skills/tomarigi-report", l, false), file: "~/.codex/config.toml" },
          ];
          const block = page.locator(".report-paste");
          const items = block.locator(".report-paste-item");
          if ((await items.count()) !== want.length) failures.push(`${lang} ${w}x${h}: ${await items.count()} blocks, not ${want.length}`);
          for (const [i, wi] of want.entries()) {
            const item = items.nth(i);
            const shown = (await item.locator(".settings-file-code code").innerText()).trim();
            if (shown !== wi.text) failures.push(`${lang} ${w}x${h}: block ${i} shows "${shown}"`);
            const file = await item.locator(".report-paste-where .report-paste-path").innerText();
            if (file !== wi.file) failures.push(`${lang} ${w}x${h}: block ${i} goes into ${file}`);
          }
          await items.first().scrollIntoViewIfNeeded();
          const before = join(OUT, `${section}-paste-${lang}-${w}x${h}.png`);
          await page.screenshot({ path: before });
          console.log(before);
          // The mock's origin (http, not localhost) isn't a secure context, so the page has no Clipboard API and
          // copyText takes its other way, a field's selection and the copy command: what it copies is read from the
          // copy event. With the API there, it is read back from the clipboard
          const codex = items.nth(2);
          await codex.scrollIntoViewIfNeeded();
          await page.evaluate(() => {
            window.__copied = null;
            document.addEventListener("copy", (e) => (window.__copied = e.target?.value ?? String(getSelection())), { capture: true, once: true });
          });
          await codex.locator(".settings-file-copy").click();
          await page.waitForTimeout(150);
          const copied = String(
            await page.evaluate(() => (navigator.clipboard ? navigator.clipboard.readText() : window.__copied)),
          ).trim();
          if (copied !== want[2].text) failures.push(`${lang} ${w}x${h}: the clipboard doesn't have Codex's lines`);
          const label = await codex.locator(".settings-file-copy").innerText();
          if (!/Copied|コピーしました/.test(label)) failures.push(`${lang} ${w}x${h}: the button says "${label}" after the copy`);
          const after = join(OUT, `${section}-paste-copied-${lang}-${w}x${h}.png`);
          await page.screenshot({ path: after });
          console.log(after);
          // And back to its label once its time has passed (counted from the press, 150 ms ago)
          await page.waitForTimeout(SETTINGS_COPIED_MS);
          const back = await codex.locator(".settings-file-copy").innerText();
          if (/Copied|コピーしました/.test(back)) failures.push(`${lang} ${w}x${h}: the button still says "${back}" after ${SETTINGS_COPIED_MS} ms`);
          // The lines under the blocks: the earlier text, and turning reports off (an element shot of the block,
          // taller than the scrolling pane, comes out blank)
          await block.locator(".settings-note").last().scrollIntoViewIfNeeded();
          await page.waitForTimeout(150);
          const end = join(OUT, `${section}-paste-end-${lang}-${w}x${h}.png`);
          await page.screenshot({ path: end });
          console.log(end);
        }
        if (section === "icons" && (await page.locator(".icon-set-toggle").count()) > 0) {
          await page.locator(".settings-content").evaluate((e) => e.scrollTo(0, 0));
          await page.locator(".icon-set-toggle").first().click();
          await page.waitForTimeout(300);
          const pressed = join(OUT, `${section}-${lang}-${w}x${h}-pressed.png`);
          await page.screenshot({ path: pressed });
          console.log(pressed);
        }
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
for (const f of failures) console.error(`R27 check failed: ${f}`);
if (failures.length > 0) process.exit(1);
