// Liveness of agents that write no pid file (docs/design/agents.md "Agents"): a session is alive while a process of its
// agent runs in the session's cwd. The processes come from ps (tty_processes in Rust) and their cwd from lsof
// (process_cwds); which sessions they stand for is decided here (matchSessionsToProcesses)
import { invoke } from "@tauri-apps/api/core";
import { basename } from "./paths";

export interface AgentProcess {
  pid: number;
  tty: string;
  startedAt?: number; // epoch ms, to the second; absent when the process's start couldn't be read
  cwd: string;
}

export interface AgentProcessScan {
  processes: AgentProcess[];
  // false when ps or lsof failed on this read; birds are not removed on such reads
  reliable: boolean;
}

/**
 * argv split on whitespace. A double-quoted part is one argument: Windows command lines come quoted where an
 * argument has spaces (tty_processes in Rust). ps on macOS / Linux prints no quotes, so a path with spaces there just
 * isn't recognised
 */
export function argvOf(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]).filter(Boolean);
}

/** The file name of a path, "/" or "\\" separated. A Windows ".exe" is dropped so `opencode.exe` reads as opencode */
export function basenameOf(path: string): string {
  return basename(path).replace(/\.exe$/i, "");
}

/**
 * The program a command line runs: argv[0], or the script after an interpreter (node / bun and their flags), so
 * that `node /opt/homebrew/bin/gemini` reads as gemini. Returns the full path
 */
export function programOf(argv: string[]): string | undefined {
  const first = argv[0];
  if (!first) return undefined;
  if (!/^(node|bun|nodejs)$/.test(basenameOf(first))) return first;
  return argv.slice(1).find((arg) => !arg.startsWith("-"));
}

/** Matcher for agents whose program is named `name` (a binary, or a script run by node / bun) */
export function programNamed(name: string): (argv: string[]) => boolean {
  return (argv) => {
    const program = programOf(argv);
    return program !== undefined && basenameOf(program) === name;
  };
}

/**
 * Processes with a tty per agent kind, with their cwd. One ps and one lsof per read, shared by every agent.
 * matchers: kind → whether a command line is that agent's process
 */
export async function loadAgentProcesses<K extends string>(
  matchers: Map<K, (argv: string[]) => boolean>,
): Promise<{ byKind: Map<K, AgentProcess[]>; reliable: boolean }> {
  const byKind = new Map<K, AgentProcess[]>([...matchers.keys()].map((k) => [k, []]));
  if (matchers.size === 0) return { byKind, reliable: true };
  const ps = await invoke<{
    processes: { pid: number; tty: string; startedAtMs: number | null; command: string }[];
    reliable: boolean;
  }>("tty_processes").catch(() => ({ processes: [], reliable: false }));
  if (!ps.reliable) return { byKind, reliable: false };
  const picked: { kind: K; pid: number; tty: string; startedAt?: number }[] = [];
  for (const p of ps.processes) {
    const argv = argvOf(p.command);
    for (const [kind, matches] of matchers) {
      if (matches(argv)) {
        picked.push({ kind, pid: p.pid, tty: p.tty, ...(p.startedAtMs != null && { startedAt: p.startedAtMs }) });
        break;
      }
    }
  }
  if (picked.length === 0) return { byKind, reliable: true };
  const lsof = await invoke<{ cwds: [number, string][]; reliable: boolean }>("process_cwds", {
    pids: picked.map((p) => p.pid),
  }).catch(() => ({ cwds: [] as [number, string][], reliable: false }));
  if (!lsof.reliable) return { byKind, reliable: false };
  const cwdOf = new Map(lsof.cwds);
  for (const p of picked) {
    const cwd = cwdOf.get(p.pid);
    // Ended between ps and lsof
    if (cwd === undefined) continue;
    byKind.get(p.kind)?.push({ pid: p.pid, tty: p.tty, cwd, ...(p.startedAt !== undefined && { startedAt: p.startedAt }) });
  }
  return { byKind, reliable: true };
}

// ps gives the start time to the second, and a session file can be created in the same second
const START_SLACK_MS = 2_000;

export interface SessionCandidate {
  id: string;
  key: string | undefined; // what a process's cwd is compared with (the cwd, or the folder name derived from it)
  writtenAt: number; // epoch ms of the session's last write
}

export interface ProcessMatch {
  // The pid to jump to. Only the session written last in a cwd gets one (the newest process there)
  pid?: number;
  cwd: string;
}

// A process whose start couldn't be read counts as the oldest where processes are ordered, and as started at the
// epoch where the earliest start is taken: it can't rule out any session, so no running agent is counted as ended
const UNKNOWN_START = 0;
const startOf = (p: { startedAt?: number }) => p.startedAt ?? UNKNOWN_START;
// ...but it can't be a thread's owner: nothing says the thread was created after it started. Its threads are left over
const canOwnThreads = (p: { startedAt?: number }): p is { startedAt: number } => p.startedAt !== undefined;

/** Earliest start among the processes; sessions last written before it can't belong to any of them */
export function earliestStart(processes: { startedAt?: number }[]): number | undefined {
  return processes.length === 0 ? undefined : Math.min(...processes.map(startOf)) - START_SLACK_MS;
}

/**
 * Which sessions are alive (docs/design/agents.md "Agents"): when N processes of one agent share a cwd, the N sessions in
 * that cwd written since that agent's processes started, latest first, are alive. The session written last gets
 * the newest process as its jump target; the others have no pid
 */
export function matchSessionsToProcesses(
  sessions: SessionCandidate[],
  processes: { pid: number; startedAt?: number; cwd: string; key: string }[],
): Map<string, ProcessMatch> {
  const result = new Map<string, ProcessMatch>();
  const byKey = new Map<string, typeof processes>();
  for (const p of processes) byKey.set(p.key, [...(byKey.get(p.key) ?? []), p]);
  for (const [key, group] of byKey) {
    const newestFirst = [...group].sort((a, b) => startOf(b) - startOf(a));
    const since = earliestStart(group) ?? Infinity;
    const alive = sessions
      .filter((s) => s.key === key && s.writtenAt >= since)
      .sort((a, b) => b.writtenAt - a.writtenAt)
      .slice(0, group.length);
    alive.forEach((s, i) => {
      result.set(s.id, { pid: i === 0 ? newestFirst[0].pid : undefined, cwd: newestFirst[0].cwd });
    });
  }
  return result;
}

export interface ThreadCandidate extends SessionCandidate {
  createdAt: number | undefined; // epoch ms the thread was created (Codex: the time in its UUIDv7 id)
}

/**
 * Codex threads held open by the shared app-server, matched one to one to the TUI processes in their cwd
 * (docs/design/agents.md "Agents"). processes also holds TUIs seen before that have exited (alive: false). A thread
 * belongs to the TUI that started last before it was created, and ends with it; of two threads for one live TUI,
 * the one written last is the one it is on. The others (resumed threads created before every known TUI there,
 * threads it left, and threads whose owner ended while a live TUI of unknown start is there) take the live TUIs
 * left over one at a time, written last first, each the TUI started last. A thread whose owner ended takes only a
 * TUI of unknown start. A thread left without a TUI is not alive
 */
export function matchThreadsToProcesses(
  threads: ThreadCandidate[],
  processes: { pid: number; startedAt?: number; cwd: string; key: string; alive: boolean }[],
): Map<string, ProcessMatch> {
  const result = new Map<string, ProcessMatch>();
  const byKey = new Map<string, typeof processes>();
  for (const p of processes) byKey.set(p.key, [...(byKey.get(p.key) ?? []), p]);
  for (const [key, group] of byKey) {
    const byProcess = new Map<number, ThreadCandidate>();
    // An ended owner can't say whether the thread was made under a live TUI whose start is unknown, so such a thread
    // (unknownStartOnly) may only take those TUIs: a live TUI whose start is known started after the owner or before
    // the thread, and says nothing about it
    const leftover: { thread: ThreadCandidate; unknownStartOnly: boolean }[] = [];
    const liveWithUnknownStart = group.some((p) => p.alive && !canOwnThreads(p));
    for (const t of threads.filter((t) => t.key === key)) {
      const created = t.createdAt;
      const owner =
        created === undefined
          ? undefined
          : group.filter((p): p is typeof p & { startedAt: number } => canOwnThreads(p) && p.startedAt - START_SLACK_MS <= created).sort((a, b) => startOf(b) - startOf(a))[0];
      if (!owner) {
        leftover.push({ thread: t, unknownStartOnly: false });
        continue;
      }
      if (!owner.alive) {
        if (liveWithUnknownStart) leftover.push({ thread: t, unknownStartOnly: true });
        continue;
      }
      const before = byProcess.get(owner.pid);
      if (before && before.writtenAt >= t.writtenAt) {
        leftover.push({ thread: t, unknownStartOnly: false });
        continue;
      }
      if (before) leftover.push({ thread: before, unknownStartOnly: false });
      byProcess.set(owner.pid, t);
    }
    const free = group.filter((p) => p.alive && !byProcess.has(p.pid)).sort((a, b) => startOf(b) - startOf(a));
    for (const { thread, unknownStartOnly } of leftover.sort((a, b) => b.thread.writtenAt - a.thread.writtenAt)) {
      const i = free.findIndex((p) => !unknownStartOnly || !canOwnThreads(p));
      if (i < 0) continue;
      byProcess.set(free[i].pid, thread);
      free.splice(i, 1);
    }
    for (const p of group) {
      const t = byProcess.get(p.pid);
      if (t) result.set(t.id, { pid: p.pid, cwd: p.cwd });
    }
  }
  return result;
}

/** The creation time in a UUIDv7 (its first 48 bits, epoch ms); undefined for other ids */
export function uuidV7Time(id: string): number | undefined {
  const m = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-/i.exec(id);
  return m ? parseInt(m[1] + m[2], 16) : undefined;
}
