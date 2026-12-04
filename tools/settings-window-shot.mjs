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
  ["foreign", "foreign,missing"],
  ["broken", "broken,missing"],
  ["not-installed", "missing,none"],
  ["cleared", "ours,none"],
  // R17's switch turned on
  ["auto-open", "ours,ours"],
];
mkdirSync(OUT, { recursive: true });

const only = process.argv.slice(2);
const browser = await launch();
try {
  for (const lang of LANGS) {
    for (const [w, h] of SIZES) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        deviceScaleFactor: 2,
        locale: { en: "en-US", ja: "ja-JP" }[lang] ?? lang,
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
        }
        // Reports: each state of the skill's rows (docs/design/reports.md "Registering the skill (RB2, RB8, RB10, RB11)"), right after
        // registering, and after "Delete sent files now"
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
