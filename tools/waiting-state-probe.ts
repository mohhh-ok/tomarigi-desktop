// What a session that waits on a report shows, read from the real thing (docs/design/close-requests.md, "Checked before
// designing such a report"). The sessions run in panes of a private tmux server, never in the user's terminal, and the
// debug build of the report command writes into a folder of this tool's own, so no report reaches a running Tomarigi.
//   bun tools/waiting-state-probe.ts app <reports folder>      stands in for the app: keeps handler.json fresh
//   bun tools/waiting-state-probe.ts start <tmux socket name> <reports folder> <cwd> <agent command...>
//   bun tools/waiting-state-probe.ts watch <tmux socket name>  prints each pane's title, its agent's process tree and,
//                                                              for Claude Code, its session file's status, on change
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROGRAM = process.env.REPORT_SEND ?? join(import.meta.dir, "..", "src-tauri", "target", "debug", "tomarigi-report-send");
const [mode, arg] = process.argv.slice(2);
const text = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: "utf8" }).stdout ?? "";

async function app(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const startedAt = text(PROGRAM, ["--start-time", String(process.pid)]).trim();
  if (!startedAt) throw new Error(`no start time from ${PROGRAM}: a debug build is needed`);
  for (;;) {
    writeFileSync(join(dir, "handler.json"), JSON.stringify({ pid: process.pid, startedAt, checkout: "/probe", at: Date.now() }));
    await Bun.sleep(1000);
  }
}

interface Proc {
  pid: number;
  ppid: number;
  tty: string;
  command: string;
}

function processes(): Proc[] {
  return text("ps", ["-axo", "pid=,ppid=,tty=,command="])
    .split("\n")
    .flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), tty: m[3], command: m[4] }] : [];
    });
}

function tree(all: Proc[], root: number, depth = 0): string[] {
  return all
    .filter((p) => p.ppid === root)
    .flatMap((p) => [`${"  ".repeat(depth)}${p.pid} ${p.tty} ${p.command.replace(/\s+/g, " ").slice(0, 110)}`, ...tree(all, p.pid, depth + 1)]);
}

function claudeStatus(pid: number): string {
  for (const config of [process.env.CLAUDE_CONFIG_DIR, join(homedir(), ".claude")]) {
    const file = config && join(config, "sessions", `${pid}.json`);
    if (!file || !existsSync(file)) continue;
    try {
      const { status, waitingFor, sessionId } = JSON.parse(readFileSync(file, "utf8"));
      return `status=${status} waitingFor=${waitingFor ?? "-"} session=${sessionId}`;
    } catch {
      return "status unreadable";
    }
  }
  return "";
}

async function watch(socket: string) {
  const last = new Map<string, string>();
  for (;;) {
    const all = processes();
    const panes = text("tmux", ["-L", socket, "list-panes", "-a", "-F", "#{pane_id}\t#{pane_pid}\t#{pane_tty}\t#{pane_title}"]);
    for (const line of panes.split("\n").filter(Boolean)) {
      const [id, pid, tty, title] = line.split("\t");
      // The spinner's frames are one state
      const steady = title.replace(/[⠀-⣿]/gu, "⠿");
      const seen = [
        `title=${JSON.stringify(steady)} ttyRead=${Math.round(statSync(tty).atimeMs / 1000)}`,
        claudeStatus(Number(pid)),
        ...tree(all, Number(pid)).map((l) => `    ${l}`),
      ]
        .filter(Boolean)
        .join("\n");
      if (last.get(id) === seen) continue;
      last.set(id, seen);
      console.log(`${new Date().toISOString().slice(11, 19)} ${id} pid ${pid}\n${seen}`);
    }
    await Bun.sleep(1000);
  }
}

/** Runs a session in a new pane of the private server, without the variables of the session this is run from */
function start(socket: string, [reports, cwd, ...command]: string[]) {
  const drop = Object.keys(process.env).filter((k) => /^(CLAUDE|CODEX|TOMARIGI)/.test(k) && k !== "CLAUDE_CONFIG_DIR");
  // A wrapper around bun may set a proxy that lives only as long as this tool
  drop.push("HTTPS_PROXY", "HTTP_PROXY", "GLOBAL_AGENT_HTTP_PROXY", "NODE_EXTRA_CA_CERTS");
  const env = ["env", ...drop.flatMap((k) => ["-u", k]), `TOMARIGI_REPORTS_DIR=${reports}`, "TOMARIGI_HANDOVER_DIRS="];
  const args = ["-L", socket, "-f", "/dev/null", "new-session", "-d", "-x", "160", "-y", "50", "-c", cwd, "--", ...env, ...command];
  const ran = spawnSync("tmux", args, { stdio: "inherit" });
  process.exit(ran.status ?? 1);
}

if (mode === "start" && arg) start(arg, process.argv.slice(4));
else if (mode === "app" && arg) await app(arg);
else if (mode === "watch" && arg) await watch(arg);
else {
  console.error("Usage: bun tools/waiting-state-probe.ts app <reports folder> | start <tmux socket name> <reports folder> <cwd> <command...> | watch <tmux socket name>");
  process.exit(2);
}
