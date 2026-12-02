// The Requests tab is on only in a local dev run (docs/design/requests.md "Local dev only"): the release build's JS has
// none of it. Built with the same `vite build` that `bun run build` ends with; the dev-flavoured build (NODE_ENV
// development, Vite's import.meta.env.DEV true) has it, so the check can't pass by looking for the wrong strings
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REQUESTS_TASK, SENT_REQUESTS_TASK } from "../src/lib/requests-judge.ts";

const ROOT = join(import.meta.dir, "..");
const outDirs: string[] = [];

function buildJs(env: Record<string, string>): string {
  const outDir = mkdtempSync(join(tmpdir(), "tomarigi-requests-build-"));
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

// What only the feature's code carries: the turn end's prompt, the prompt right after a message is sent (from its own
// part: both open with the same sentence), the tab's panel, the requests' log lines
const MARKS = [
  REQUESTS_TASK.systemPrompt.slice(0, 60),
  SENT_REQUESTS_TASK.systemPrompt.slice(SENT_REQUESTS_TASK.systemPrompt.indexOf("The user has just sent")).slice(0, 40),
  "tabpanel-requests",
  "[requests]",
  "[requests] sent",
];

afterAll(() => {
  for (const dir of outDirs) rmSync(dir, { recursive: true, force: true });
});

describe("the release build has no Requests tab", () => {
  test("vite build: none of the feature's code", () => {
    const js = buildJs({ NODE_ENV: "production" });
    for (const mark of MARKS) expect(js.includes(mark), mark).toBe(false);
  }, 60_000);

  test("the dev-flavoured build has all of it", () => {
    const js = buildJs({ NODE_ENV: "development" });
    for (const mark of MARKS) expect(js.includes(mark), mark).toBe(true);
  }, 60_000);
});
