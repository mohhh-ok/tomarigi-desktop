// Reports are on only in a local dev run (docs/design/reports.md "Release build"): the release build's JS has none of
// them. Built with the same `vite build` that `bun run build` ends with; the dev-flavoured build (NODE_ENV development,
// Vite's import.meta.env.DEV true) has them, so the check can't pass by looking for the wrong strings
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const outDirs: string[] = [];

function buildJs(env: Record<string, string>): string {
  const outDir = mkdtempSync(join(tmpdir(), "tomarigi-reports-build-"));
  outDirs.push(outDir);
  execFileSync(join(ROOT, "node_modules/.bin/vite"), ["build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: "pipe",
  });
  const assets = join(outDir, "assets");
  return readdirSync(assets)
    .filter((name) => name.endsWith(".js"))
    .map((name) => readFileSync(join(assets, name), "utf8"))
    .join("\n");
}

// What only the feature's code carries: the commands and events to the dev run, the window's root class, and the
// Markdown layout's rule that puts source lines on blocks (with markdown-it itself, which only it uses)
const MARKS = [
  "reports_list",
  "reports_open",
  "reports_link_skill",
  "reports-changed",
  "report-close-requested",
  "reports_attach",
  "report-drag",
  "report-app",
  "source_lines",
];

afterAll(() => {
  for (const dir of outDirs) rmSync(dir, { recursive: true, force: true });
});

describe("the release build has no reports", () => {
  test("vite build: none of the feature's code", () => {
    const js = buildJs({ NODE_ENV: "production" });
    for (const mark of MARKS) expect(js.includes(mark), mark).toBe(false);
  }, 60_000);

  test("the dev-flavoured build has all of it", () => {
    const js = buildJs({ NODE_ENV: "development" });
    for (const mark of MARKS) expect(js.includes(mark), mark).toBe(true);
  }, 60_000);
});
