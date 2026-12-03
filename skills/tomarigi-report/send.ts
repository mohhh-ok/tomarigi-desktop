// Sends a Markdown report to the tomarigi dev run and waits for the user's comments (docs/design/reports.md
// "The command"). Prints one line of JSON on stdout when it ends. Run with bun: `bun send.ts <report.md>`
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const MAX_BYTES = 1024 * 1024;
// The dev run rewrites handler.json every 2 s; older than this, it is taken as gone
const HANDLER_FRESH_MS = 10_000;
const POLL_MS = 500;

export const reportsDir = () => process.env.TOMARIGI_REPORTS_DIR ?? join(homedir(), ".tomarigi", "dev", "reports");

type Failure = "no-session" | "no-dev-run" | "not-found" | "too-large" | "usage";

function fail(reason: Failure, message: string): never {
  console.log(JSON.stringify({ status: "error", reason, message }));
  process.exit(1);
}

/** The process's start time as `ps` prints it, so a pid reused by another process isn't taken for it */
export function processStart(pid: number): string | undefined {
  const out = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" });
  const text = out.status === 0 ? out.stdout.trim() : "";
  return text || undefined;
}

function writeAtomic(path: string, text: string) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, path);
}

function readJson(path: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function devRunIsUp(dir: string, now: number): boolean {
  const handler = readJson(join(dir, "handler.json"));
  if (!handler || typeof handler.pid !== "number" || typeof handler.at !== "number") return false;
  if (now - handler.at > HANDLER_FRESH_MS) return false;
  return processStart(handler.pid) === handler.startedAt;
}

function newId(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${stamp}-${randomBytes(4).toString("hex")}`;
}

function main() {
  const arg = process.argv[2];
  if (!arg) fail("usage", "Usage: bun send.ts <report.md>");
  const claude = process.env.CLAUDE_CODE_SESSION_ID;
  const codex = process.env.CODEX_THREAD_ID;
  const agent = claude ? "claude" : codex ? "codex" : undefined;
  const sessionId = claude || codex;
  if (!agent || !sessionId)
    fail("no-session", "Not run by a Claude Code or Codex session (no CLAUDE_CODE_SESSION_ID or CODEX_THREAD_ID).");

  const dir = reportsDir();
  if (!devRunIsUp(dir, Date.now()))
    fail(
      "no-dev-run",
      "No tomarigi dev run is up to show the report. Start `bun run dev` in the tomarigi-desktop repo, or show the report another way.",
    );

  const path = resolve(arg);
  if (!existsSync(path) || !statSync(path).isFile()) fail("not-found", `No file at ${arg}.`);
  if (statSync(path).size > MAX_BYTES) fail("too-large", `The report is over 1 MB (${statSync(path).size} bytes).`);
  const markdown = readFileSync(path, "utf8");
  const realSource = realpathSync(path);
  const title = /^#\s+(.+?)\s*#*\s*$/m.exec(markdown)?.[1] ?? basename(path);

  // The same file sent again from the same session replaces the older one; another file waits beside it (R10)
  for (const name of readdirSync(dir)) {
    const meta = readJson(join(dir, name, "meta.json"));
    if (!meta || meta.agent !== agent || meta.sessionId !== sessionId || meta.realSource !== realSource) continue;
    if (existsSync(join(dir, name, "result.json"))) continue;
    writeAtomic(join(dir, name, "result.json"), JSON.stringify({ status: "replaced" }));
  }

  const now = new Date();
  const id = newId(now);
  const folder = join(dir, id);
  mkdirSync(folder, { mode: 0o700 });
  chmodSync(folder, 0o700);
  writeAtomic(join(folder, "report.md"), markdown);
  const waiterStart = processStart(process.pid);
  writeAtomic(
    join(folder, "meta.json"),
    JSON.stringify({
      v: 1,
      id,
      agent,
      sessionId,
      cwd: process.cwd(),
      source: arg,
      realSource,
      title,
      sentAt: now.getTime(),
      waiter: { pid: process.pid, startedAt: waiterStart },
    }),
  );
  console.error(`Waiting for the user's comments on "${title}"…`);

  const resultPath = join(folder, "result.json");
  const timer = setInterval(() => {
    const result = readJson(resultPath);
    if (!result) return;
    clearInterval(timer);
    console.log(JSON.stringify(result));
    rmSync(folder, { recursive: true, force: true });
    process.exit(0);
  }, POLL_MS);
}

if (import.meta.main) main();
