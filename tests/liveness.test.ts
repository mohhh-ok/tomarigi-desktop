// Birds are shown while their process is alive and removed once it ends, never because of elapsed time
// (docs/design/removing-ended-birds.md "Removing birds of ended sessions"). Runs the real scanSessions against fixture folders.
// invoke is mocked: fs_* read the fixture files, live_sessions / live_codex_threads follow the same steps as the
// Rust commands (ps for Claude Code, lsof on thread-writer-locks for Codex) against real processes.
import { afterAll, describe, expect, mock, test } from "bun:test";
import { coreWith } from "./helpers/tauri-core-mock.ts";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const entryOf = (name: string, st: fs.Stats) => ({
  name,
  kind: st.isDirectory() ? "directory" : "file",
  size: st.size,
  mtimeMs: Math.floor(st.mtimeMs),
});
const wrap = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (e) {
    throw (e as NodeJS.ErrnoException).code === "ENOENT" ? `NotFound: ${(e as NodeJS.ErrnoException).path}` : String(e);
  }
};
const isAlive = (pid: number) => {
  try {
    execFileSync("ps", ["-p", String(pid)]);
    return true;
  } catch {
    return false;
  }
};

// focus_session calls from focusSession (sessionId, and "+app" when asked to fall back to the app), and the level
// each sessionId answers (Rust's FocusResult)
const focusCalls: string[] = [];
const focusResults = new Map<string, "pane" | "app" | "none">();
// Claude Code sessions the Claude desktop app runs (open_desktop_session opens them; it is "none" for any other)
const desktopSessions = new Set<string>();
// live_sessions answers by configDir that bypass ps, to drive reads exactly (sessions listed as alive, reliable or not)
const liveOverride = new Map<string, { sessions: object[]; reliable: boolean }>();
// Agents without a pid file (docs/design/agents.md "Agents"): stand-in processes and the command line ps shows for each.
// tty_processes answers with the ones still alive; process_cwds runs the real lsof on them
const agentCommands = new Map<number, { command: string; startedAtMs: number }>();
// Lock holders that live_codex_threads reports as the shared codex app-server (Rust reads their command line)
const appServerPids = new Set<number>();
let psFails = false;
// OpenCode's database as the Rust side returns it (src-tauri/src/opencode.rs), by dbPath
const openCodeDbs = new Map<string, { sessions: object[]; tails: Map<string, object[]> }>();
// Sakana Code's global session index (src-tauri/src/sakana.rs), by dbPath; heldFiles represents transcripts open by an
// active Sakana session, including one in the desktop app
const sakanaDbs = new Map<string, { sessions: { id: string; project: string }[]; unreadable?: boolean }>();
const heldFiles = new Set<string>();
// program_open_files: the desktop app (sakanacode, no terminal) runs; a terminal process of the agent is given by pid.
// With either, the agent holds the files in heldFiles. Each call and each fs_stat path is recorded
let sakanaAppRunning = false;
// Windows: a process's open files can't be listed (files: null), so the app asks held_files per file
let programFilesListable = true;
const programFileCalls: { pids: number[]; names: string[] }[] = [];
const statPaths: string[] = [];
const heldFileCalls: string[][] = [];
// scan_peer_names answers by transcript path (the Rust command is tested in src-tauri); the rest get no traces
const peerScans = new Map<string, object>();
const peerScanCalls: { path: string; start: number; beforeFirstPrompt?: object }[] = [];
// The desktop app's records, as desktop_started_cards reads them (the Rust command is tested in src-tauri): sessions
// started from cards (the starter's local id and the task id, and when the record was written), and each session's
// local id by its transcript id. spawnedUnreadable stands for records that can't be read; cardReads keeps each call
const spawnedRecords: { parent: string; taskId: string; writtenAt: number }[] = [];
const desktopHosts = new Map<string, string>();
let spawnedUnreadable = false;
const cardReads: { parents: { cli: string; host: string | null }[]; sinceMs: number }[] = [];
// The desktop app's records as desktop_side_chats reads them (the Rust command is tested in src-tauri): by local id,
// whether the record is a side chat's (`spawnedFrom.btw`); an id not here has no record or can't be read yet.
// sideChatAsks keeps the ids of each call
const sideChatRecords = new Map<string, boolean>();
const sideChatAsks: string[][] = [];

mock.module("@tauri-apps/api/core", () => coreWith({
  isTauri: () => false,
  invoke: async (cmd: string, args: Record<string, never>) => {
    switch (cmd) {
      case "fs_list":
        return wrap(() =>
          fs.readdirSync(args.path).map((n) => entryOf(n, fs.statSync(path.join(args.path, n)))),
        );
      case "fs_stat":
        statPaths.push(args.path);
        return wrap(() => entryOf(path.basename(args.path), fs.statSync(args.path)));
      case "fs_read":
        return wrap(() => {
          const fd = fs.openSync(args.path, "r");
          const buf = Buffer.alloc(Math.max(0, (args.end as number) - (args.start as number)));
          const n = fs.readSync(fd, buf, 0, buf.length, args.start);
          fs.closeSync(fd);
          return buf.subarray(0, n).toString("utf8");
        });
      case "live_sessions": {
        const override = liveOverride.get(args.configDir);
        if (override) return { present: true, ...override };
        const dir = path.join(args.configDir, "sessions");
        if (!fs.existsSync(dir)) return { present: false, sessions: [], reliable: true };
        const sessions = fs
          .readdirSync(dir)
          .filter((n) => n.endsWith(".json"))
          .map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")));
        return { present: true, sessions: sessions.filter((s) => isAlive(s.pid)), reliable: true };
      }
      case "live_codex_threads": {
        const dir = path.join(args.codexDir, "thread-writer-locks");
        if (!fs.existsSync(dir)) return { threads: [], reliable: true };
        let out = "";
        try {
          out = execFileSync("lsof", ["-w", "-F", "pn", "+d", dir]).toString();
        } catch (e) {
          out = String((e as { stdout?: Buffer }).stdout ?? ""); // exits with 1 even when files are found
        }
        const threads: { threadId: string; pid: number; shared: boolean }[] = [];
        let pid = 0;
        for (const line of out.split("\n")) {
          if (line.startsWith("p")) pid = Number(line.slice(1));
          const file = line.startsWith("n") ? path.basename(line.slice(1)) : "";
          if (file.endsWith(".lock") && !file.startsWith(".")) {
            threads.push({ threadId: file.slice(0, -5), pid, shared: appServerPids.has(pid) });
          }
        }
        return { threads, reliable: true };
      }
      case "tty_processes":
        if (psFails) return { processes: [], reliable: false };
        return {
          processes: [...agentCommands]
            .filter(([pid]) => isAlive(pid))
            .map(([pid, p]) => ({ pid, tty: "ttys009", startedAtMs: p.startedAtMs, command: p.command })),
          reliable: true,
        };
      case "process_cwds": {
        const pids = args.pids as number[];
        let out = "";
        try {
          out = execFileSync("lsof", ["-w", "-a", "-d", "cwd", "-p", pids.join(","), "-Fn"]).toString();
        } catch (e) {
          out = String((e as { stdout?: Buffer }).stdout ?? "");
        }
        const cwds: [number, string][] = [];
        let pid = 0;
        for (const l of out.split("\n")) {
          if (l.startsWith("p")) pid = Number(l.slice(1));
          if (l.startsWith("n")) cwds.push([pid, l.slice(1)]);
        }
        return { cwds, reliable: true };
      }
      case "alive_pids":
        return { alive: (args.pids as number[]).filter(isAlive), reliable: true };
      case "opencode_sessions": {
        const db = openCodeDbs.get(args.dbPath);
        return db ? { present: true, sessions: db.sessions, reliable: true } : { present: false, sessions: [], reliable: true };
      }
      case "opencode_tail":
        return openCodeDbs.get(args.dbPath)?.tails.get(args.sessionId) ?? null;
      case "sakana_sessions": {
        const db = sakanaDbs.get(args.dbPath);
        if (db?.unreadable) return { present: true, sessions: [], reliable: false };
        return db ? { present: true, sessions: db.sessions, reliable: true } : { present: false, sessions: [], reliable: true };
      }
      case "program_open_files": {
        const pids = args.pids as number[];
        const names = args.names as string[];
        programFileCalls.push({ pids, names });
        const running = pids.length > 0 || (sakanaAppRunning && names.includes("sakanacode"));
        if (!programFilesListable) return { running, files: null, reliable: true };
        const files = running ? [...heldFiles].filter((f) => f.endsWith(args.suffix as string)) : [];
        return { running, files, reliable: true };
      }
      case "held_files":
        heldFileCalls.push(args.paths as string[]);
        return (args.paths as string[]).map((p) => heldFiles.has(p));
      case "scan_peer_names":
        peerScanCalls.push({ path: args.path, start: args.start as number, beforeFirstPrompt: args.beforeFirstPrompt as object | undefined });
        return peerScans.get(args.path) ?? { names: [], end: 0 };
      case "desktop_started_cards": {
        const parents = args.parents as { cli: string; host: string | null }[];
        cardReads.push({ parents, sinceMs: args.sinceMs as number });
        if (spawnedUnreadable) return { hosts: [], spawned: [], read: 0, readAtMs: Date.now(), reliable: false };
        const hosts: [string, string][] = parents.flatMap((p) => {
          const host = p.host === null ? desktopHosts.get(p.cli) : undefined;
          return host ? [[p.cli, host] as [string, string]] : [];
        });
        const hostOf = (p: { cli: string; host: string | null }) => p.host ?? hosts.find(([cli]) => cli === p.cli)?.[1];
        const fresh = spawnedRecords.filter((r) => r.writtenAt >= (args.sinceMs as number));
        const spawned = parents.flatMap((p) =>
          fresh.filter((r) => r.parent === hostOf(p)).map((r) => ({ cli: p.cli, taskId: r.taskId })),
        );
        return { hosts, spawned, read: fresh.length, readAtMs: Date.now(), reliable: true };
      }
      case "desktop_side_chats": {
        const ids = args.ids as string[];
        sideChatAsks.push(ids);
        return { answers: ids.flatMap((id) => (sideChatRecords.has(id) ? [[id, sideChatRecords.get(id)]] : [])), reliable: true };
      }
      case "log":
        return;
      case "focus_pid":
        focusCalls.push(`pid=${args.pid}${args.fallbackToApp ? "+app" : ""}`);
        return { level: "pane", detail: "" };
      case "open_desktop_session":
        if (!desktopSessions.has(args.sessionId)) return { level: "none", detail: "not a desktop session" };
        focusCalls.push(`desktop:${args.sessionId}`);
        return { level: "pane", detail: "" };
      case "focus_session":
        focusCalls.push(args.fallbackToApp ? `${args.sessionId}+app` : args.sessionId);
        return { level: focusResults.get(args.sessionId) ?? "none", detail: "" };
      default:
        throw `unmocked ${cmd}`;
    }
  },
}));

const { NativeDirectoryHandle } = await import("../src/lib/native-fs.ts");
const { scanSessions, jumpPidOf } = await import("../src/lib/sessions.ts");
const { focusTargetOf, focusSession } = await import("../src/lib/terminal-focus.ts");
const { cursorProjectSlug } = await import("../src/lib/cursor-transcript.ts");
const { startedCardCache, cardReadSince, pruneCaches, typedCache, tailCache } = await import("../src/lib/session-store.ts");
const { cardKey } = await import("../src/lib/proposals.ts");
type Roots = Parameters<typeof scanSessions>[0];

const base = fs.mkdtempSync(path.join(os.tmpdir(), "tomarigi-test-"));
const children: ChildProcess[] = [];
afterAll(() => {
  for (const c of children) c.kill();
  fs.rmSync(base, { recursive: true, force: true });
});

const MIN = 60_000;
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const line = (o: object) => JSON.stringify(o) + "\n";
const setMtime = (file: string, msAgo: number) => {
  const t = new Date(Date.now() - msAgo);
  fs.utimesSync(file, t, t);
};
const rootOf = (id: string, kind: string, p: string) =>
  ({ id, kind, label: id, path: p, builtin: true, handle: new NativeDirectoryHandle(p) }) as unknown as Roots[number];
/** A stand-in for the agent process. Its pid is what sessions/<pid>.json or the lock holder points at */
const startProcess = (command = "exec sleep 600") => {
  const child = spawn("sh", ["-c", command], { stdio: "ignore" });
  children.push(child);
  return child;
};
const stop = async (child: ChildProcess) => {
  child.kill();
  while (isAlive(child.pid!)) await Bun.sleep(20);
};
/** Birds are removed only after MISSES_TO_END (2) reliable scans in a row, so scan twice */
const scanTwice = async (roots: Roots) => {
  await scanSessions(roots);
  return scanSessions(roots);
};

/** A Claude Code config dir with one session whose transcript was last written `idleMs` ago */
function claudeFixture(name: string, sessionId: string, idleMs: number) {
  const config = path.join(base, name);
  const proj = path.join(config, "projects", "-tmp-" + name);
  fs.mkdirSync(proj, { recursive: true });
  fs.mkdirSync(path.join(config, "sessions"), { recursive: true });
  const transcript = path.join(proj, `${sessionId}.jsonl`);
  fs.writeFileSync(
    transcript,
    line({ type: "user", timestamp: iso(idleMs + MIN), cwd: `/tmp/${name}`, entrypoint: "cli", message: { role: "user", content: "task" } }) +
      line({ type: "assistant", timestamp: iso(idleMs), cwd: `/tmp/${name}`, message: { role: "assistant", content: [{ type: "text", text: "done" }] } }),
  );
  setMtime(transcript, idleMs);
  const live = (pid: number) =>
    fs.writeFileSync(path.join(config, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: `/tmp/${name}`, status: "idle" }));
  return { config, proj, transcript, live, roots: [rootOf(name, "claude", path.join(config, "projects"))] };
}

describe("Claude Code", () => {
  test("a live session idle for hours keeps its bird; it is removed once the process ends", async () => {
    const sid = "11111111-0000-4000-8000-000000000001";
    const fx = claudeFixture("idle", sid, 3 * 60 * MIN);
    const proc = startProcess();
    fx.live(proc.pid!);

    const alive = await scanTwice(fx.roots);
    expect(alive.views.map((v) => v.id)).toEqual([`idle/-tmp-idle/${sid}.jsonl`]);
    expect(alive.views[0].sinceMs).toBeGreaterThan(30 * MIN);

    await stop(proc);
    expect((await scanTwice(fx.roots)).views).toEqual([]);
  });

  test("a transcript whose process already ended gets no bird, even if it was written recently or touched", async () => {
    const fx = claudeFixture("dead", "22222222-0000-4000-8000-000000000002", 2_000);
    expect((await scanTwice(fx.roots)).views).toEqual([]);
    fs.appendFileSync(fx.transcript, line({ type: "last-prompt", lastPrompt: "x" }));
    expect((await scanTwice(fx.roots)).views).toEqual([]);
  });

  test("a session handed over to another session loses its bird even though its old process is still alive", async () => {
    const sid = "44444444-0000-4000-8000-000000000004";
    const fx = claudeFixture("handoff", sid, 2 * MIN);
    const proc = startProcess();
    fx.live(proc.pid!);
    expect((await scanTwice(fx.roots)).views.length).toBe(1);

    fs.appendFileSync(
      fx.transcript,
      line({ type: "continued-in", timestamp: iso(0), sessionId: sid, continuedInSessionId: "55555555-0000-4000-8000-000000000005" }),
    );
    expect((await scanTwice(fx.roots)).views).toEqual([]);
  });

  test("clicking the session a conversation was handed over to jumps to the pane of the process it came from", async () => {
    const oldSid = "66666666-0000-4000-8000-000000000006";
    const newSid = "77777777-0000-4000-8000-000000000007";
    const fx = claudeFixture("jump", oldSid, 2 * MIN);
    // The old process stays alive after the handover and keeps showing the conversation in its pane
    const oldProc = startProcess();
    fx.live(oldProc.pid!);
    fs.appendFileSync(
      fx.transcript,
      line({ type: "continued-in", timestamp: iso(0), sessionId: oldSid, continuedInSessionId: newSid }),
    );
    await scanSessions(fx.roots);
    // The new session runs in a background process whose tty isn't a terminal pane; the old process's pane shows it
    focusResults.set(newSid, "none");
    focusResults.set(oldSid, "pane");
    focusCalls.length = 0;
    await focusSession(`jump/-tmp-jump/${newSid}.jsonl`, fx.roots);
    expect(focusCalls).toEqual([newSid, oldSid]);

    // When the new session's own pane is found, it stops there
    focusResults.set(newSid, "pane");
    focusCalls.length = 0;
    await focusSession(`jump/-tmp-jump/${newSid}.jsonl`, fx.roots);
    expect(focusCalls).toEqual([newSid]);

    // When no pane is found in any of them, the app owning the first session is brought to the front
    focusResults.set(newSid, "none");
    focusResults.set(oldSid, "none");
    focusCalls.length = 0;
    await focusSession(`jump/-tmp-jump/${newSid}.jsonl`, fx.roots);
    expect(focusCalls).toEqual([newSid, oldSid, `${newSid}+app`]);
  });

  test("a session of the Claude desktop app opens there before any terminal is looked for; its chick opens it too", async () => {
    const sid = "88888888-0000-4000-8000-000000000008";
    const fx = claudeFixture("app-k", sid, 2 * MIN);
    fx.live(startProcess().pid!);
    await scanSessions(fx.roots);
    desktopSessions.add(sid);
    focusCalls.length = 0;
    await focusSession(`app-k/-tmp-app-k/${sid}.jsonl`, fx.roots);
    await focusSession(`app-k/-tmp-app-k/${sid}.jsonl/agent-a1.jsonl`, fx.roots);
    expect(focusCalls).toEqual([`desktop:${sid}`, `desktop:${sid}`]);
    // Not one of the app's: its terminal pane, as before
    desktopSessions.delete(sid);
    focusResults.set(sid, "pane");
    focusCalls.length = 0;
    await focusSession(`app-k/-tmp-app-k/${sid}.jsonl`, fx.roots);
    expect(focusCalls).toEqual([`${sid}+app`]);
  });

  test("a chick without a completion record stays however long it is idle, and leaves once completion is recorded", async () => {
    const sid = "33333333-0000-4000-8000-000000000003";
    const taskId = "a0123456789abcdef";
    const fx = claudeFixture("chick", sid, 49 * MIN);
    const proc = startProcess();
    fx.live(proc.pid!);
    const chick = path.join(fx.proj, sid, "subagents", `agent-${taskId}.jsonl`);
    fs.mkdirSync(path.dirname(chick), { recursive: true });
    fs.writeFileSync(
      chick,
      line({ type: "assistant", isSidechain: true, timestamp: iso(40 * MIN), message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "long" } }] } }),
    );
    setMtime(chick, 40 * MIN);
    setMtime(fx.transcript, 49 * MIN);

    const before = await scanTwice(fx.roots);
    expect(before.views[0].chicks?.length).toBe(1);

    fs.appendFileSync(
      fx.transcript,
      line({ type: "queue-operation", operation: "enqueue", timestamp: iso(0), content: `<task-notification><task-id>${taskId}</task-id><status>completed</status></task-notification>` }),
    );
    // Push the record far out of the tail window; the ledger reads the whole transcript
    let filler = "";
    for (let i = 0; i < 400; i++) filler += line({ type: "system", timestamp: iso(0), content: "x".repeat(500) });
    fs.appendFileSync(fx.transcript, filler);
    const after = await scanSessions(fx.roots);
    expect(after.views[0].chicks ?? []).toEqual([]);
  });
});

describe("Claude Code: whether something can wake a stopped session", () => {
  test("nothing running gives unwakeableForMs; a background command started in the session clears it", async () => {
    const sid = "66666666-0000-4000-8000-000000000006";
    const fx = claudeFixture("wake", sid, 2 * MIN);
    const proc = startProcess();
    fx.live(proc.pid!);
    expect((await scanTwice(fx.roots)).views[0].unwakeableForMs).toBeGreaterThanOrEqual(2 * MIN);

    fs.appendFileSync(
      fx.transcript,
      line({ type: "user", timestamp: iso(MIN), toolUseResult: { backgroundTaskId: "bgwake1" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tw1", content: "started" }] } }) +
        line({ type: "assistant", timestamp: iso(MIN), message: { role: "assistant", content: [{ type: "text", text: "It runs in the background." }] } }),
    );
    setMtime(fx.transcript, MIN);
    expect((await scanSessions(fx.roots)).views[0].unwakeableForMs).toBeUndefined();
  });
});

describe("Claude Code: filler replies while its own background command runs (docs/design/turn-verdicts.md, Input)", () => {
  // The shape of the case: a reply saying it will push once its checks pass, a test run and a typecheck started in the
  // background, the typecheck's notification and a report each answered with only "No response requested.", the
  // test run still going (made-up text)
  const sid = "77777777-0000-4000-8000-000000000007";
  const spoken = "Merged the fix. The full test run and the typecheck are going; I push once both pass.";
  // Claude Code writes a notification as a queue line, then as the user line that starts the next turn
  const notification = (taskId: string, msAgo: number) => {
    const content = `<task-notification>\n<task-id>${taskId}</task-id>\n<status>completed</status>\n</task-notification>`;
    return (
      line({ type: "queue-operation", operation: "enqueue", timestamp: iso(msAgo + 5), content }) +
      line({ type: "user", timestamp: iso(msAgo), origin: { kind: "task-notification" }, message: { role: "user", content } })
    );
  };
  const reply = (text: string, msAgo: number) =>
    line({ type: "assistant", timestamp: iso(msAgo), message: { role: "assistant", content: [{ type: "text", text }] } });
  const started = (taskId: string, toolUseId: string, msAgo: number) =>
    line({
      type: "user",
      timestamp: iso(msAgo),
      toolUseResult: { backgroundTaskId: taskId },
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: `running in background with ID: ${taskId}` }] },
    });

  test("the bird and the concierge show working, no done comes from the fillers, and the filler never stands for the turn", async () => {
    const { conciergeStatusOf } = await import("../src/lib/concierge-status.ts");
    const fx = claudeFixture("filler", sid, 3 * MIN);
    fs.appendFileSync(
      fx.transcript,
      started("bgtestrun1", "tt1", 170_000) +
        started("bgtypecheck1", "tt2", 169_000) +
        reply(spoken, 168_000) +
        notification("bgtypecheck1", 160_000) +
        reply("No response requested.", 155_000) +
        line({ type: "user", timestamp: iso(150_000), origin: { kind: "peer" }, message: { role: "user", content: "review: no findings" } }) +
        reply("No response requested.", 149_000),
    );
    setMtime(fx.transcript, 149_000);
    const proc = startProcess();
    fx.live(proc.pid!);
    const pending = await scanTwice(fx.roots);
    const view = pending.views.find((v) => v.id.endsWith(`${sid}.jsonl`))!;
    expect(view.state).toBe("working");
    expect(view.wakePending).toBe(true);
    expect(view.reply).toBeUndefined();
    expect(conciergeStatusOf({ ...view, continuing: false })).toBe("working");
    const doneAt = (r: typeof pending) => r.events.filter((e) => e.sessionId === view.id && e.type === "done");
    expect(doneAt(pending)).toEqual([]);

    // The test run has ended, and a filler answered its notification too: the bird stops, and the turn is still the spoken reply's
    fs.appendFileSync(fx.transcript, notification("bgtestrun1", 61_000) + reply("No response requested.", 60_000));
    setMtime(fx.transcript, 60_000);
    const ended = (await scanSessions(fx.roots)).views.find((v) => v.id === view.id)!;
    expect(ended.state).toBe("done");
    expect(ended.wakePending).toBeUndefined();
    expect(ended.reply?.text).toBe(spoken);
  });

  test("a reply that asks shows its question while its own background command runs; one that doesn't stays working", async () => {
    const { withTurnVerdict, needsAnswer } = await import("../src/lib/turn-verdict.ts");
    const asksSid = "77777777-0000-4000-8000-000000000008";
    const asks = "The migration is drafted and the build runs in the background. May I apply it to the staging database?";
    const fx = claudeFixture("filler-asks", asksSid, 3 * MIN);
    fs.appendFileSync(
      fx.transcript,
      line({ type: "user", timestamp: iso(175_000), message: { role: "user", content: "draft the migration" } }) +
        started("bgbuild1", "tb1", 170_000) +
        reply(asks, 168_000),
    );
    setMtime(fx.transcript, 168_000);
    const proc = startProcess();
    fx.live(proc.pid!);
    // One scan: the held reply's user messages come from the same scan that first reads them
    const scanned = await scanSessions(fx.roots);
    const view = scanned.views.find((v) => v.id.endsWith(`${asksSid}.jsonl`))!;
    // What the other readers get from the scan stays as the wake made it: working, no reply (the requests skip it), and
    // no done read out while the build runs
    expect(view.state).toBe("working");
    expect(view.reply).toBeUndefined();
    expect(view.heldByWake).toMatchObject({ state: "done", reply: { text: asks } });
    expect(view.heldByWake?.userMessages?.map((m) => m.text)).toEqual(["draft the migration"]);
    // (the fixture's own first turn, "done", has its done before the build started)
    expect(scanned.events.filter((e) => e.sessionId === view.id && e.type === "done" && e.assistantText !== "done")).toEqual([]);

    // An asking verdict puts it back to done with its reply, so the "?" and the line show
    const asked = withTurnVerdict(view, { ask: { status: "asking" }, line: "Asks whether to apply the migration", continuing: true });
    expect(asked.state).toBe("done");
    expect(asked.reply?.text).toBe(asks);
    expect(asked.summary).toBe("Asks whether to apply the migration");
    expect(needsAnswer(asked.state, asked.ask)).toBe(true);
    expect(asked.heldByWake).toBeUndefined();

    // Not asking, or no answer yet: working, no reply, no "?", no line, continuing from the wake
    for (const turn of [{ ask: { status: "not_asking" as const }, line: "Drafted the migration", continuing: false }, { ask: { status: "pending" as const } }, undefined]) {
      const kept = withTurnVerdict(view, turn);
      expect(kept.state).toBe("working");
      expect(kept.reply).toBeUndefined();
      expect(kept.ask).toBeUndefined();
      expect(kept.summary).toBeUndefined();
      expect(kept.continuing).toBe(true);
      expect(kept.heldByWake).toBeUndefined();
    }
  });
});

describe("Claude Code liveness reads", () => {
  const sid = (n: number) => `88888888-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const liveRead = (config: string, sessions: object[], reliable = true) =>
    liveOverride.set(config, { sessions, reliable });

  test("a bird seen alive is removed only after MISSES_TO_END (2) reliable reads in a row without it", async () => {
    const id = sid(1);
    const fx = claudeFixture("miss", id, 2 * MIN);
    const alive = { pid: 1, sessionId: id, status: "idle" };
    liveRead(fx.config, [alive]);
    expect((await scanSessions(fx.roots)).views.length).toBe(1);

    liveRead(fx.config, []);
    expect((await scanSessions(fx.roots)).views.length).toBe(1);
    // Seen again: the count starts over
    liveRead(fx.config, [alive]);
    expect((await scanSessions(fx.roots)).views.length).toBe(1);
    liveRead(fx.config, []);
    expect((await scanSessions(fx.roots)).views.length).toBe(1);
    expect((await scanSessions(fx.roots)).views).toEqual([]);
  });

  test("an unreliable read neither removes nor counts", async () => {
    const id = sid(2);
    const fx = claudeFixture("unreliable", id, 2 * MIN);
    liveRead(fx.config, [{ pid: 1, sessionId: id, status: "idle" }]);
    expect((await scanSessions(fx.roots)).views.length).toBe(1);

    liveRead(fx.config, [], false);
    for (let i = 0; i < 3; i++) expect((await scanSessions(fx.roots)).views.length).toBe(1);
    liveRead(fx.config, []);
    expect((await scanSessions(fx.roots)).views.length).toBe(1);
    liveRead(fx.config, [], false);
    expect((await scanSessions(fx.roots)).views.length).toBe(1);
    liveRead(fx.config, []);
    expect((await scanSessions(fx.roots)).views).toEqual([]);
  });

  test("a transcript that appears after the first listing is shown during the grace without a live session", async () => {
    const fx = claudeFixture("grace", sid(3), 2 * MIN);
    liveRead(fx.config, []);
    // Already there on the first listing: no grace
    expect((await scanTwice(fx.roots)).views).toEqual([]);

    const fresh = sid(4);
    fs.writeFileSync(
      path.join(fx.proj, `${fresh}.jsonl`),
      line({ type: "user", timestamp: iso(0), cwd: "/tmp/grace", entrypoint: "cli", message: { role: "user", content: "new" } }),
    );
    const shown = await scanTwice(fx.roots);
    expect(shown.views.map((v) => v.id)).toEqual([`grace/-tmp-grace/${fresh}.jsonl`]);
    expect(shown.views[0].state).toBe("working");
  });

  test("status waiting in the sessions file makes the bird waiting", async () => {
    const id = sid(5);
    const fx = claudeFixture("waiting", id, 2 * MIN);
    liveRead(fx.config, [{ pid: 1, sessionId: id, status: "idle" }]);
    expect((await scanSessions(fx.roots)).views[0].state).toBe("done");
    liveRead(fx.config, [{ pid: 1, sessionId: id, status: "waiting" }]);
    expect((await scanSessions(fx.roots)).views[0].state).toBe("waiting");
  });

  test("done dozes off after DOZE_MS (5 minutes) since the last write", async () => {
    const id = sid(6);
    const fx = claudeFixture("doze", id, 5 * MIN + 10_000);
    liveRead(fx.config, [{ pid: 1, sessionId: id, status: "idle" }]);
    expect((await scanSessions(fx.roots)).views[0].state).toBe("dozing");
  });
});

// docs/design/side-chats-and-forks.md "Side chats and forked sessions of the Claude desktop app". Shaped like the real records on this machine:
// the side chat's transcript starts with its main session's lines copied with the main session's id, its process
// lingers idle after its turn, and its record has spawnedFrom.btw; ids and names made up
describe("side chats of the Claude desktop app", () => {
  const sid = (n: number) => `5cde0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const liveRead = (config: string, sessions: object[]) => liveOverride.set(config, { sessions, reliable: true });
  /** A desktop app main session and, beside it, a transcript started as a fork of it (a side chat or another fork) */
  function forkFixture(name: string, mainId: string, forkId: string) {
    const fx = claudeFixture(name, mainId, 2 * MIN);
    const main = fs.readFileSync(fx.transcript, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.stringify({ ...JSON.parse(l), sessionId: mainId }));
    fs.writeFileSync(fx.transcript, main.join("\n") + "\n");
    const forkPath = path.join(fx.proj, `${forkId}.jsonl`);
    const writeFork = () =>
      fs.writeFileSync(
        forkPath,
        main.join("\n") +
          "\n" +
          line({ type: "user", sessionId: forkId, timestamp: iso(MIN + 5_000), turnOrigin: "human", origin: { kind: "human" }, cwd: `/tmp/${name}`, entrypoint: "claude-desktop", message: { role: "user", content: "what is X" } }) +
          line({ type: "assistant", sessionId: forkId, timestamp: iso(MIN), cwd: `/tmp/${name}`, message: { role: "assistant", content: [{ type: "text", text: "X is a header" }] } }),
      );
    return { ...fx, forkPath, writeFork, mainView: `${name}/-tmp-${name}/${mainId}.jsonl`, forkView: `${name}/-tmp-${name}/${forkId}.jsonl` };
  }
  const live = (id: string, pid: number, host?: string) => ({ pid, sessionId: id, status: "idle", entrypoint: "claude-desktop", ...(host && { hostSessionId: host }) });

  test("a side chat whose process lingers gets no bird, isn't linked, and its main session doesn't watch it", async () => {
    const mainId = sid(1);
    const sideId = sid(2);
    const fx = forkFixture("btw", mainId, sideId);
    fx.writeFork();
    sideChatRecords.set(`local_${mainId}`, false);
    sideChatRecords.set(`local_${sideId}`, true);
    liveRead(fx.config, [live(mainId, 1, `local_${mainId}`), live(sideId, 2, `local_${sideId}`)]);
    // The main session's traces name the side chat (as a link to it would)
    peerScans.set(fx.transcript, { names: [[`local_${sideId}`, iso(MIN)]], end: 0 });
    sideChatAsks.length = 0;
    const first = await scanTwice(fx.roots);
    expect(first.views.map((v) => v.id)).toEqual([fx.mainView]);
    expect(first.views[0].peers ?? []).toEqual([]);
    expect(first.views[0].watching).toBeUndefined();
    expect(first.events.filter((e) => e.sessionId === fx.forkView)).toEqual([]);
    // Each record is read once: the second load asks for nothing
    expect(sideChatAsks).toEqual([[`local_${mainId}`, `local_${sideId}`]]);
  });

  test("a side chat shown before its record could be read leaves on the load that reads it, with its Recent activity rows", async () => {
    const mainId = sid(3);
    const sideId = sid(4);
    const fx = forkFixture("btwlate", mainId, sideId);
    fx.writeFork();
    sideChatRecords.set(`local_${mainId}`, false);
    liveRead(fx.config, [live(mainId, 3, `local_${mainId}`), live(sideId, 4, `local_${sideId}`)]);
    const before = await scanTwice(fx.roots);
    expect(before.views.map((v) => v.id).sort()).toEqual([fx.mainView, fx.forkView].sort());
    expect(before.events.some((e) => e.sessionId === fx.forkView)).toBe(true);
    // Its own lines only: its state comes from its reply, not from the main session's copied turn
    expect(before.views.find((v) => v.id === fx.forkView)?.state).toBe("done");

    sideChatRecords.set(`local_${sideId}`, true);
    const after = await scanSessions(fx.roots);
    expect(after.views.map((v) => v.id)).toEqual([fx.mainView]);
    expect(after.events.filter((e) => e.sessionId === fx.forkView)).toEqual([]);
    // Leaving made no event of its own (no ended row, nothing to read aloud)
    expect(after.events.length).toBe(before.events.filter((e) => e.sessionId !== fx.forkView).length);
  });

  test("a new side chat whose sessions file isn't there yet is dropped on its first load by its own id", async () => {
    const mainId = sid(5);
    const sideId = sid(6);
    const fx = forkFixture("btwnew", mainId, sideId);
    sideChatRecords.set(`local_${mainId}`, false);
    liveRead(fx.config, [live(mainId, 5, `local_${mainId}`)]);
    await scanTwice(fx.roots);
    // The transcript appears after the first listing (within the grace), before its process is seen
    fx.writeFork();
    sideChatRecords.set(`local_${sideId}`, true);
    const shown = await scanSessions(fx.roots);
    expect(shown.views.map((v) => v.id)).toEqual([fx.mainView]);
  });

  test("a fork another session started is shown, judged from its own lines; the main session is unchanged", async () => {
    const mainId = sid(7);
    const forkId = sid(8);
    const fx = forkFixture("fork", mainId, forkId);
    fx.writeFork();
    sideChatRecords.set(`local_${mainId}`, false);
    sideChatRecords.set(`local_${forkId}`, false);
    liveRead(fx.config, [live(mainId, 7, `local_${mainId}`), live(forkId, 8, `local_${forkId}`)]);
    const shown = await scanTwice(fx.roots);
    expect(shown.views.map((v) => v.id).sort()).toEqual([fx.mainView, fx.forkView].sort());
    expect(shown.views.find((v) => v.id === fx.forkView)?.state).toBe("done");
    expect(shown.views.find((v) => v.id === fx.mainView)?.state).toBe("done");
  });

  test("a session whose record isn't found is shown as usual, and asked about again on the next load", async () => {
    const id = sid(9);
    const fx = claudeFixture("norecord", id, 2 * MIN);
    liveRead(fx.config, [live(id, 9, `local_${id}`)]);
    sideChatAsks.length = 0;
    const shown = await scanTwice(fx.roots);
    expect(shown.views.map((v) => v.id)).toEqual([`norecord/-tmp-norecord/${id}.jsonl`]);
    expect(sideChatAsks).toEqual([[`local_${id}`], [`local_${id}`]]);
    // A terminal session (no hostSessionId) is never asked about
    const cli = sid(10);
    const fx2 = claudeFixture("terminal", cli, 2 * MIN);
    liveRead(fx2.config, [{ pid: 10, sessionId: cli, status: "idle" }]);
    sideChatAsks.length = 0;
    expect((await scanTwice(fx2.roots)).views.length).toBe(1);
    expect(sideChatAsks).toEqual([]);
  });
});

describe("a Claude desktop app session that leaves a proposal card", () => {
  // The reported scene: the parent proposed a session as a card and ended asking the user to start it (docs/design/waiting-question-mark.md "The "?"
  // for sessions waiting on you"). It waits on the user until the desktop app's record of a session says it came from
  // that card, and that stays after the session ends and after this app restarts
  const PARENT_HOST = "local_0a1b2c3d-0000-4000-8000-000000000001";
  const CHILD_HOST = "local_0a1b2c3d-0000-4000-8000-000000000002";
  const TITLE = "検索結果に画像を出す";
  let scene = 0;

  /** A parent whose last turn left the card task_id; returns how to scan it and how to start a child from the card */
  function parentWithCard(taskId: string, opts: { hostInSessionsFile?: boolean } = {}) {
    const name = `proposal-${++scene}`;
    const config = path.join(base, name);
    const proj = path.join(config, "projects", `-tmp-${name}`);
    fs.mkdirSync(proj, { recursive: true });
    const parentId = `99999999-0000-4000-8000-${String(scene * 2).padStart(12, "0")}`;
    const childId = `99999999-0000-4000-8000-${String(scene * 2 + 1).padStart(12, "0")}`;
    const parentFile = path.join(proj, `${parentId}.jsonl`);
    const at = (msAgo: number, o: object) => line({ timestamp: iso(msAgo), cwd: `/tmp/${name}`, ...o });
    fs.writeFileSync(
      parentFile,
      at(3 * MIN, { type: "user", turnOrigin: "human", message: { content: "直して" } }) +
        at(2 * MIN + 10_000, {
          type: "assistant",
          message: { content: [{ type: "tool_use", id: "t1", name: "mcp__ccd_session__start_session", input: { initiation: "own_initiative", title: TITLE } }] },
        }) +
        at(2 * MIN + 9_000, {
          type: "user",
          message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: `Proposed "${TITLE}" (task_id: ${taskId}). The user sees a card` }] }] },
        }) +
        at(2 * MIN, { type: "assistant", message: { content: [{ type: "text", text: "カードを出しました。押してください。" }] } }),
    );
    const parentLive = {
      pid: 1,
      sessionId: parentId,
      status: "idle",
      ...(opts.hostInSessionsFile !== false && { hostSessionId: PARENT_HOST }),
      startedAt: Date.now() - 60 * MIN,
    };
    desktopHosts.set(parentId, PARENT_HOST);
    liveOverride.set(config, { sessions: [parentLive], reliable: true });
    const roots = [rootOf(name, "claude", path.join(config, "projects"))];
    const scan = async () => {
      const r = await scanSessions(roots);
      return { parent: r.views.find((v) => v.id.endsWith(`${parentId}.jsonl`)), child: r.views.find((v) => v.id.endsWith(`${childId}.jsonl`)) };
    };
    /** The user starts the card: the app writes the child's record and its first prompt naming the parent's notes folder */
    const startChild = (fromTask: string) => {
      spawnedRecords.push({ parent: PARENT_HOST, taskId: fromTask, writtenAt: Date.now() });
      const childFile = path.join(proj, `${childId}.jsonl`);
      fs.writeFileSync(
        childFile,
        at(0, {
          type: "user",
          turnOrigin: "host_synthetic",
          message: { content: `Shared notes folder for this group of sessions: /Users/x/Library/Application Support/Claude/side-session-notes/${PARENT_HOST}` },
        }),
      );
      peerScans.set(childFile, { names: [], firstPrompt: { turnOrigin: "host_synthetic", namedAtLaunch: false, at: iso(0) }, end: 0 });
      const childLive = { pid: 2, sessionId: childId, status: "busy", hostSessionId: CHILD_HOST, startedAt: Date.now() - 1_000 };
      liveOverride.set(config, { sessions: [parentLive, childLive], reliable: true });
    };
    const childEnds = () => liveOverride.set(config, { sessions: [parentLive], reliable: true });
    const nextTurn = () =>
      fs.appendFileSync(
        parentFile,
        at(60_000, { type: "user", turnOrigin: "human", message: { content: "ここでやって" } }) +
          at(30_000, { type: "assistant", message: { content: [{ type: "text", text: "ここで進めました。" }] } }),
      );
    return { scan, startChild, childEnds, nextTurn, childId, parentId };
  }

  test("it needs a reply until a session started from the card; that stays after the session ends and a restart", async () => {
    const p = parentWithCard("task_0000aaaa");
    const waiting = (await p.scan()).parent;
    expect(waiting?.state).toBe("waiting");
    expect(waiting?.waitingOn).toBe("proposal");
    expect(waiting?.question).toBe(TITLE);

    p.startChild("task_0000aaaa");
    const started = await p.scan();
    expect(started.parent?.state).toBe("done");
    expect(started.parent?.waitingOn).toBeUndefined();
    // The child is linked from its first prompt and taken over by its parent from its start
    expect(started.parent?.peers?.map((x) => x.sessionId)).toEqual([p.childId]);
    expect(started.child?.parentTakesOver).toBe(true);

    // The child's process ends: the link is gone, the card stays started
    p.childEnds();
    // Its bird leaves after MISSES_TO_END (2) reads without it
    await p.scan();
    const ended = (await p.scan()).parent;
    expect(ended?.peers).toBeUndefined();
    expect(ended?.state).toBe("done");

    // This app restarts: what it remembered is gone, the app's record is still there
    startedCardCache.clear();
    cardReadSince.clear();
    expect((await p.scan()).parent?.state).toBe("done");
  });

  test("a parent whose sessions file has no local id (its process ended, say) is looked up in the app's records", async () => {
    const p = parentWithCard("task_0000eeee", { hostInSessionsFile: false });
    cardReads.length = 0;
    expect((await p.scan()).parent?.waitingOn).toBe("proposal");
    expect(cardReads.at(-1)?.parents).toEqual([{ cli: p.parentId, host: null }]);
    p.startChild("task_0000eeee");
    expect((await p.scan()).parent?.state).toBe("done");
    // Looked up once: later reads pass the local id found
    expect(cardReads.at(-1)?.parents).toEqual([{ cli: p.parentId, host: PARENT_HOST }]);
  });

  test("the first read goes back to the card, later ones ask only for records written since", async () => {
    const p = parentWithCard("task_0000ffff");
    cardReads.length = 0;
    await p.scan();
    await p.scan();
    await p.scan();
    const sinces = cardReads.map((r) => r.sinceMs);
    expect(sinces).toHaveLength(3);
    // The card's time first (2 minutes and 9 seconds ago), then each read's start less the overlap
    expect(sinces[0]).toBeLessThan(Date.now() - 2 * MIN);
    expect(sinces[1]).toBeGreaterThan(Date.now() - 10_000);
    expect(sinces[2]).toBeGreaterThanOrEqual(sinces[1]);
    // A record written before the last read's start, less the overlap, isn't read again
    spawnedRecords.push({ parent: PARENT_HOST, taskId: "task_old", writtenAt: Date.now() - MIN });
    await p.scan();
    expect(cardReads.at(-1)?.sinceMs).toBeGreaterThan(Date.now() - MIN);
  });

  test("what is remembered about cards goes with the session's bird", () => {
    startedCardCache.add(cardKey("gone/-tmp-gone/x.jsonl", "task_z"));
    cardReadSince.set(cardKey("gone/-tmp-gone/x.jsonl", "task_y"), 1);
    pruneCaches([], new Set());
    expect(startedCardCache.has(cardKey("gone/-tmp-gone/x.jsonl", "task_z"))).toBe(false);
    expect(cardReadSince.size).toBe(0);
  });

  test("a session from another card, or linked without a record, doesn't start it", async () => {
    const p = parentWithCard("task_0000bbbb");
    p.startChild("task_0000cccc");
    const r = await p.scan();
    expect(r.parent?.peers?.map((x) => x.sessionId)).toEqual([p.childId]);
    expect(r.parent?.waitingOn).toBe("proposal");
  });

  test("the next turn ends the wait, also when the app's records can't be read", async () => {
    const p = parentWithCard("task_0000dddd");
    spawnedUnreadable = true;
    try {
      expect((await p.scan()).parent?.waitingOn).toBe("proposal");
      p.nextTurn();
      const next = (await p.scan()).parent;
      expect(next?.state).toBe("done");
      expect(next?.waitingOn).toBeUndefined();
    } finally {
      spawnedUnreadable = false;
    }
  });
});

test("a session whose blocked call Claude Code asks about needs a reply, though its status is idle", async () => {
  const name = "blocked-call";
  const config = path.join(base, name);
  const proj = path.join(config, "projects", `-tmp-${name}`);
  fs.mkdirSync(proj, { recursive: true });
  const id = "77777777-0000-4000-8000-000000000001";
  const file = path.join(proj, `${id}.jsonl`);
  fs.writeFileSync(file, line({ timestamp: iso(MIN), type: "assistant", cwd: `/tmp/${name}`, message: { content: [{ type: "text", text: "What's left is to delete it." }] } }));
  liveOverride.set(config, { sessions: [{ pid: 1, sessionId: id, status: "idle", startedAt: Date.now() - 60 * MIN }], reliable: true });
  const roots = [rootOf(name, "claude", path.join(config, "projects"))];
  const scan = async () => (await scanSessions(roots)).views.find((v) => v.id.endsWith(`${id}.jsonl`));
  expect((await scan())?.state).toBe("done");
  peerScans.set(file, { names: [], end: 0, blockedCalls: { pending: [{ key: "k", label: "Delete the build", at: iso(2 * MIN) }] } });
  expect(await scan()).toMatchObject({ state: "waiting", waitingOn: "blocked_call", question: "Delete the build" });
  peerScans.set(file, { names: [], end: 0, blockedCalls: { pending: [] } });
  expect((await scan())?.state).toBe("done");
});

test("a transcript whose first prompt has not come is read on from where the last read ended, not from the top", async () => {
  const name = "no-first-prompt";
  const config = path.join(base, name);
  const proj = path.join(config, "projects", `-tmp-${name}`);
  fs.mkdirSync(proj, { recursive: true });
  const id = "88888888-0000-4000-8000-000000000001";
  const file = path.join(proj, `${id}.jsonl`);
  fs.writeFileSync(file, line({ timestamp: iso(MIN), type: "assistant", cwd: `/tmp/${name}`, message: { content: [{ type: "text", text: "Ready." }] } }));
  liveOverride.set(config, { sessions: [{ pid: 1, sessionId: id, status: "idle", startedAt: Date.now() - 60 * MIN }], reliable: true });
  const roots = [rootOf(name, "claude", path.join(config, "projects"))];
  const beforeFirstPrompt = { namedAtLaunch: true, sessionStartAt: null };
  peerScans.set(file, { names: [], start: 0, end: 700, beforeFirstPrompt });
  await scanSessions(roots);
  peerScans.set(file, { names: [], start: 700, end: 900, firstPrompt: { turnOrigin: "human", namedAtLaunch: true, at: iso(0) } });
  await scanSessions(roots);
  await scanSessions(roots);
  expect(peerScanCalls.filter((c) => c.path === file)).toEqual([
    { path: file, start: 0, beforeFirstPrompt: undefined },
    { path: file, start: 700, beforeFirstPrompt },
    { path: file, start: 900, beforeFirstPrompt: undefined },
  ]);
});

describe("a session started in a terminal by another", () => {
  // docs/design/watching.md "Watching": the parent watches the child from the child's first prompt, before either sends
  // a message. The parent ran a script that opened a pane (its command doesn't show the name); the child's first prompt
  // says to report to the parent with SendMessage
  function fixture(name: string, scene: number, opts: { prompt: string; parentToolMsAgo: number; childProcMsAgo?: number }) {
    const config = path.join(base, name);
    const proj = path.join(config, "projects", "-tmp-" + name);
    fs.mkdirSync(proj, { recursive: true });
    const parentId = `88888888-0000-4000-8000-${String(scene * 2).padStart(12, "0")}`;
    const childId = `88888888-0000-4000-8000-${String(scene * 2 + 1).padStart(12, "0")}`;
    const parentFile = path.join(proj, `${parentId}.jsonl`);
    const childFile = path.join(proj, `${childId}.jsonl`);
    const at = (msAgo: number, o: object) => line({ timestamp: iso(msAgo), cwd: `/tmp/${name}`, ...o });
    fs.writeFileSync(
      parentFile,
      at(MIN, { type: "user", turnOrigin: "human", message: { content: "子に任せて" } }) +
        at(opts.parentToolMsAgo + 500, {
          type: "assistant",
          message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "sh spawn.sh /w /tmp/brief.md" } }] },
        }) +
        at(opts.parentToolMsAgo, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1", content: "ok" }] } }) +
        at(opts.parentToolMsAgo - 200, { type: "assistant", message: { content: [{ type: "text", text: "子を立てました。" }] } }),
    );
    fs.writeFileSync(
      childFile,
      line({ type: "agent-name", agentName: `${name}-kid` }) +
        at(1_000, { type: "attachment", attachment: { hookEvent: "SessionStart" } }) +
        at(990, { type: "user", turnOrigin: "human", message: { content: opts.prompt } }) +
        at(100, { type: "assistant", message: { content: [{ type: "tool_use", id: "c1", name: "Read", input: { file_path: "/w/a" } }] } }),
    );
    const sendLines = opts.prompt.split("\n").filter((l) => l.includes("SendMessage"));
    peerScans.set(childFile, {
      names: [],
      firstPrompt: { turnOrigin: "human", namedAtLaunch: true, sessionStartAt: iso(1_000), at: iso(990), ...(sendLines.length > 0 && { sendLines }) },
      end: 0,
      start: 0,
      toolMarks: [iso(100)],
    });
    peerScans.set(parentFile, {
      names: [],
      firstPrompt: { turnOrigin: "human", namedAtLaunch: false, at: iso(MIN) },
      end: 0,
      start: 0,
      toolMarks: [iso(opts.parentToolMsAgo + 500), iso(opts.parentToolMsAgo)],
    });
    liveOverride.set(config, {
      sessions: [
        { pid: 1, sessionId: parentId, name: `${name}-45`, status: "idle", startedAt: Date.now() - 60 * MIN },
        {
          pid: 2,
          sessionId: childId,
          name: `${name}-kid`,
          status: "busy",
          startedAt: Date.now() - 1_500,
          ...(opts.childProcMsAgo !== undefined && { procStartedAt: Date.now() - opts.childProcMsAgo }),
        },
      ],
      reliable: true,
    });
    const roots = [rootOf(name, "claude", path.join(config, "projects"))];
    return async () => {
      const r = await scanSessions(roots);
      return {
        parent: r.views.find((v) => v.id.endsWith(`${parentId}.jsonl`)),
        child: r.views.find((v) => v.id.endsWith(`${childId}.jsonl`)),
        childId,
        childFile,
        parentFile,
      };
    };
  }

  test("its parent watches it from its first prompt", async () => {
    const scan = fixture("launchp", 1, { prompt: "直して\n- 区切りごとに SendMessage で `launchp-45` に報告する", parentToolMsAgo: 20_000 });
    const { parent, child, childId } = await scan();
    expect(parent?.peers?.map((p) => p.sessionId)).toEqual([childId]);
    expect(parent?.watching).toBe(1);
    expect(child?.parentTakesOver).toBe(true);
  });

  test("not when the prompt names no running session, or the parent wasn't at work then", async () => {
    const none = await fixture("launchq", 2, { prompt: "直して\n- SendMessage で `someone-else` に報告する", parentToolMsAgo: 20_000 })();
    expect(none.parent?.watching).toBeUndefined();
    expect(none.parent?.peers ?? []).toEqual([]);
    const idle = await fixture("launchr", 3, { prompt: "- SendMessage で `launchr-45` に報告する", parentToolMsAgo: 5 * MIN })();
    expect(idle.parent?.watching).toBeUndefined();
  });

  test("also when the child got past the folder trust dialog minutes after its process started", async () => {
    // The parent started it 5 minutes ago and has done nothing since; the child's file appeared only now
    const late = await fixture("launchs", 4, { prompt: "- SendMessage で `launchs-45` に報告する", parentToolMsAgo: 5 * MIN, childProcMsAgo: 5 * MIN - 3_000 })();
    expect(late.parent?.peers?.map((p) => p.sessionId)).toEqual([late.childId]);
    expect(late.parent?.watching).toBe(1);
    // Every comparison of starts reads the process's start: the child's view and the link to it agree
    expect(late.parent?.peers?.[0].startedAt).toBeLessThan(Date.now() - 4 * MIN);
    expect(late.child?.startedAt).toBe(late.parent?.peers?.[0].startedAt);
  });

  test("it stays linked after the parent's marks around the child's start are pushed out", async () => {
    const scan = fixture("launcht", 5, { prompt: "- SendMessage で `launcht-45` に報告する", parentToolMsAgo: 20_000 });
    const first = await scan();
    expect(first.parent?.watching).toBe(1);
    // The parent went on to make 2,000 more tool calls (the newest ones kept), all later than the window
    peerScans.set(first.parentFile, {
      names: [],
      end: 0,
      toolMarks: Array.from({ length: 2_000 }, (_, i) => iso(60 * MIN + i)),
    });
    const next = await scan();
    expect(next.parent?.peers?.map((p) => p.sessionId)).toEqual([first.childId]);
    expect(next.parent?.watching).toBe(1);
  });

  // docs/design/turn-verdicts.md "Turn verdicts", Input: what the reply's turn sent the parent is read at the reply's time,
  // not at a filler's written after a background command's notification (made-up text)
  describe("a question sent to the parent, then a filler after a background command's notification", () => {
    const question = "Two ways to fix the cache: drop it, or key it by user. Which one?";
    const spoken = "Sent the parent the two ways to fix the cache; I wait for its answer.";
    const childLine = (msAgo: number, o: object) => line({ timestamp: iso(msAgo), ...o });
    // Claude Code writes a notification as a queue line, then as the user line that starts the next turn
    const notification = (taskId: string, msAgo: number) => {
      const content = `<task-notification>\n<task-id>${taskId}</task-id>\n<status>completed</status>\n</task-notification>`;
      return (
        childLine(msAgo + 1, { type: "queue-operation", operation: "enqueue", content }) +
        childLine(msAgo, { type: "user", origin: { kind: "task-notification" }, message: { role: "user", content } })
      );
    };
    const text = (t: string, msAgo: number) => childLine(msAgo, { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: t }] } });
    const started = (taskId: string, toolUseId: string, msAgo: number) =>
      childLine(msAgo, {
        type: "user",
        toolUseResult: { backgroundTaskId: taskId },
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: `running in background with ID: ${taskId}` }] },
      });
    const askParent = (name: string, msAgo: number) =>
      childLine(msAgo, { type: "assistant", message: { content: [{ type: "tool_use", id: "q1", name: "SendMessage", input: { to: `${name}-45`, message: question } }] } }) +
      childLine(msAgo - 2, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "q1", content: '{"success":true}' }] } });
    /** Claude Code marks the turn as over, so the recent writes don't keep it working */
    const turnEnd = (msAgo: number) => childLine(msAgo, { type: "system", subtype: "turn_duration" });
    /** The child's process has stopped its turn */
    const childIdle = (name: string) => {
      const live = liveOverride.get(path.join(base, name))!;
      live.sessions = live.sessions.map((s) => ((s as { pid: number }).pid === 2 ? { ...s, status: "idle" } : s));
    };

    test("the reply's turn sent it: the question is the parent's, and its message goes to the asks_parent request", async () => {
      const scan = fixture("launchu", 6, { prompt: "- SendMessage で `launchu-45` に報告する", parentToolMsAgo: 20_000 });
      const { childFile } = await scan();
      fs.appendFileSync(
        childFile,
        started("bgother1", "tb1", 90) +
          askParent("launchu", 80) +
          text(spoken, 70) +
          notification("bgother1", 60) +
          text("No response requested.", 50) +
          turnEnd(45),
      );
      childIdle("launchu");
      const { child } = await scan();
      expect(child?.parentTakesOver).toBe(true);
      expect(child?.state).toBe("done");
      expect(child?.reply?.text).toBe(spoken);
      expect(child?.askSentToParent).toBe(true);
      expect(child?.parentMessages).toEqual([question]);
    });

    test("the same while its own background command still runs (the held reply)", async () => {
      const scan = fixture("launchv", 7, { prompt: "- SendMessage で `launchv-45` に報告する", parentToolMsAgo: 20_000 });
      const { childFile } = await scan();
      fs.appendFileSync(
        childFile,
        started("bglong1", "tb1", 95) +
          started("bgother1", "tb2", 90) +
          askParent("launchv", 80) +
          text(spoken, 70) +
          notification("bgother1", 60) +
          text("No response requested.", 50) +
          turnEnd(45),
      );
      childIdle("launchv");
      const { child } = await scan();
      expect(child?.state).toBe("working");
      expect(child?.reply).toBeUndefined();
      expect(child?.heldByWake?.reply.text).toBe(spoken);
      expect(child?.askSentToParent).toBe(true);
      expect(child?.parentMessages).toEqual([question]);
    });
  });
});

describe("Codex", () => {
  const codexDir = path.join(base, "codex");
  const pad = (n: number) => String(n).padStart(2, "0");
  const dayPath = (d: Date) => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  /** UUIDv7 whose timestamp is `msAgo` ago, like Codex thread ids */
  const threadIdAt = (msAgo: number, tail: string) => {
    const h = (Date.now() - msAgo).toString(16).padStart(12, "0");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-7abc-8def-${tail}`;
  };
  const addThread = (threadId: string, msAgo: number, cwd = "/tmp/codex-fixture") => {
    const dir = path.join(codexDir, "sessions", dayPath(new Date(Date.now() - msAgo)));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `rollout-x-${threadId}.jsonl`);
    fs.writeFileSync(
      file,
      line({ timestamp: iso(msAgo), type: "session_meta", payload: { id: threadId, cwd, source: "cli", thread_source: "user" } }) +
        line({ timestamp: iso(msAgo), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] } }),
    );
    setMtime(file, msAgo);
    const lock = path.join(codexDir, "thread-writer-locks", `${threadId}.lock`);
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, "");
    return lock;
  };
  const roots = [rootOf("cx", "codex", path.join(codexDir, "sessions"))];

  test("a thread held by a live codex is shown even days later; the lock file left behind after exit does not keep it", async () => {
    const oldId = threadIdAt(5 * 24 * 60 * MIN, "000000000001");
    const lock = addThread(oldId, 5 * 24 * 60 * MIN);
    const deadId = threadIdAt(60 * MIN, "000000000002");
    addThread(deadId, 60 * MIN); // lock file exists, nobody holds it
    const proc = startProcess(`exec 3<"${lock}"; exec sleep 600`);
    await Bun.sleep(200);

    const alive = await scanTwice(roots);
    expect(alive.views.map((v) => v.id)).toEqual([expect.stringContaining(oldId)]);
    // The codex holding the lock is the one to jump to
    expect(focusTargetOf(alive.views[0].id, roots)).toEqual({ kind: "pid", pid: proc.pid! });

    await stop(proc);
    expect(fs.existsSync(lock)).toBe(true);
    expect((await scanTwice(roots)).views).toEqual([]);
  });

  test("an empty Codex prompt does not revive a finished conversation beside a working one", async () => {
    const cwd = path.join(fs.realpathSync(base), "work", "codex-empty");
    fs.mkdirSync(cwd, { recursive: true });
    const terminals = [60_000, 20_000].map((age) => {
      const child = spawn("sh", ["-c", "exec sleep 600"], { stdio: "ignore", cwd });
      children.push(child);
      agentCommands.set(child.pid!, { command: "codex", startedAtMs: Date.now() - age });
      return child;
    });
    const old = threadIdAt(120_000, "000000000010");
    const empty = threadIdAt(58_000, "000000000011");
    const active = threadIdAt(19_000, "000000000012");
    const lock = path.join(codexDir, "thread-writer-locks", empty + ".lock");
    const markers = path.join(codexDir, "tui-thread-reference-capabilities");
    fs.mkdirSync(markers, { recursive: true });
    const stale = addThread(old, 30_000, cwd);
    fs.writeFileSync(lock, "");
    const later = addThread(threadIdAt(45_000, "000000000013"), 40_000, cwd);
    const server = startProcess(`exec 3<"${stale}" 4<"${addThread(active, 4000, cwd)}" 5<"${lock}" 6<"${later}"; exec sleep 600`);
    appServerPids.add(server.pid!);
    await Bun.sleep(200);
    const visible = async () => (await scanTwice(roots)).views;
    expect((await visible()).some(v => v.id.includes(old))).toBe(true);
    fs.writeFileSync(path.join(markers, empty), "");
    const working = await visible();
    expect(working.map(v => v.id)).toEqual([expect.stringContaining(active)]);
    expect(working[0].state).toBe("working");
    expect(focusTargetOf(working[0].id, roots)).toEqual({ kind: "pid", pid: terminals[1].pid! });
    addThread(empty, 0, cwd);
    const both = await visible();
    expect(both).toHaveLength(2);
    for (const [index, id] of [empty, active].entries()) {
      const view = both.find(v => v.id.includes(id))!;
      expect(focusTargetOf(view.id, roots)).toEqual({ kind: "pid", pid: terminals[index].pid! });
    }
    await stop(server);
    appServerPids.delete(server.pid!);
    for (const terminal of terminals) await stop(terminal);
  });

  test.each(["before", "after", "both"])("Codex shared server: switch around closing a TUI (%s)", async (when) => {
    const cwd = path.join(fs.realpathSync(base), "work", `codex-shared-${when}`);
    fs.mkdirSync(cwd, { recursive: true });
    /** A codex TUI in cwd, started `msAgo` ago */
    const startTui = (msAgo: number) => {
      const child = spawn("sh", ["-c", "exec sleep 600"], { stdio: "ignore", cwd });
      children.push(child);
      agentCommands.set(child.pid!, { command: "codex", startedAtMs: Date.now() - msAgo });
      return child;
    };
    // In "both", the older terminal has already switched while the newer one is still open.
    const tui1 = startTui(60_000);
    const tui2 = startTui(20_000);
    const first = threadIdAt(when === "both" ? 9_000 : 51_000, "00000000000a");
    const second = threadIdAt(11_000, "00000000000b");
    const exited = threadIdAt(120_000, "00000000000c"); // its TUI exited; the app-server still holds the lock
    const locks = [addThread(first, 8_000, cwd), addThread(second, 4_000, cwd), addThread(exited, 100_000, cwd)];
    const stale = threadIdAt(51_000, "00000000000e");
    const extra = when === "both" ? `6<"${addThread(stale, 15_000, cwd)}"` : "";
    const server = startProcess(`exec 3<"${locks[0]}" 4<"${locks[1]}" 5<"${locks[2]}" ${extra}; exec sleep 600`);
    appServerPids.add(server.pid!);
    await Bun.sleep(200);

    const shown = await scanTwice(roots);
    const byThread = (views: typeof shown.views, threadId: string) => views.find((v) => v.id.includes(threadId));
    expect(byThread(shown.views, first)).toBeDefined();
    expect(byThread(shown.views, second)).toBeDefined();
    expect(byThread(shown.views, exited)).toBeUndefined();
    expect(focusTargetOf(byThread(shown.views, first)!.id, roots)).toEqual({ kind: "pid", pid: tui1.pid! });
    expect(focusTargetOf(byThread(shown.views, second)!.id, roots)).toEqual({ kind: "pid", pid: tui2.pid! });

    // Quitting a TUI ends its bird although the app-server keeps the lock
    await stop(tui2);
    if (when !== "before") {
      const afterQuit = await scanTwice(roots);
      expect(byThread(afterQuit.views, stale)).toBeUndefined();
      expect(byThread(afterQuit.views, second)).toBeUndefined();
      expect(byThread((await scanSessions(roots)).views, second)).toBeUndefined();
      expect(focusTargetOf(byThread(afterQuit.views, first)!.id, roots)).toEqual({ kind: "pid", pid: tui1.pid! });
    }
    const fresh = threadIdAt(0, "00000000000d");
    const freshServer = startProcess(`exec 3<"${addThread(fresh, 0, cwd)}"; exec sleep 600`);
    appServerPids.add(freshServer.pid!);
    await Bun.sleep(200);
    const switched = (await scanTwice(roots)).views;
    expect(byThread(switched, first)).toBeUndefined();
    expect(byThread(switched, second)).toBeUndefined();
    expect(byThread(switched, fresh)?.state).toBe("working");
    expect(focusTargetOf(byThread(switched, fresh)!.id, roots)).toEqual({ kind: "pid", pid: tui1.pid! });
    await stop(freshServer);
    appServerPids.delete(freshServer.pid!);
    await stop(tui1);
    const none = (await scanTwice(roots)).views;
    expect([first, second, exited].map((t) => byThread(none, t))).toEqual([undefined, undefined, undefined]);
    const later = (await scanSessions(roots)).views;
    expect([first, second, exited].map((t) => byThread(later, t))).toEqual([undefined, undefined, undefined]);

    await stop(server);
    appServerPids.delete(server.pid!);
  });
});

describe("agents matched by process and cwd", () => {
  /** A stand-in for the agent's process, running in cwd, that ps shows as command */
  const startAgent = (command: string, cwd: string) => {
    const child = spawn("sh", ["-c", "exec sleep 600"], { stdio: "ignore", cwd });
    children.push(child);
    agentCommands.set(child.pid!, { command, startedAtMs: Date.now() - 1000 });
    return child;
  };
  const workDir = (name: string) => {
    const dir = path.join(fs.realpathSync(base), "work", name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };

  /** A Sakana Code index (sessions.db as sakana_sessions returns it) in its own home, with one transcript per id in cwd */
  const sakanaFixture = (name: string, cwd: string, ids: string[]) => {
    const sessionsDir = path.join(cwd, ".sakana", "sessions");
    fs.mkdirSync(sessionsDir, { recursive: true });
    const transcripts = ids.map((id) => {
      const transcript = path.join(sessionsDir, `${id}.jsonl`);
      fs.writeFileSync(
        transcript,
        line({ type: "message", ts: Date.now() - 1000, role: "user", content: "Add a test" }) +
          line({
            type: "message",
            ts: Date.now(),
            role: "assistant",
            tool_calls: [{ id: "call-1", kind: "function", function: { name: "shell", arguments: { command: "bun test" } } }],
          }),
      );
      return transcript;
    });
    const home = path.join(base, name);
    fs.mkdirSync(home, { recursive: true });
    const dbPath = path.join(home, "sessions.db");
    const sessions = ids.map((id) => ({ id, project: cwd }));
    sakanaDbs.set(dbPath, { sessions });
    return { dbPath, sessions, transcripts, roots: [rootOf(name, "sakana", home)] };
  };

  test("Sakana Code: a transcript the desktop app holds open is shown and leaves after the session closes", async () => {
    const cwd = workDir("sakana-app");
    const sessionId = "20261215010000-1234abcd";
    const { dbPath, sessions, transcripts, roots } = sakanaFixture("sk", cwd, [sessionId]);
    // An old session of another project: no process there and not open, so its transcript isn't even looked at
    const oldCwd = workDir("sakana-old");
    const old = sakanaFixture("sk-old", oldCwd, ["20250101000000-00000000"]);
    sakanaDbs.set(dbPath, { sessions: [...sessions, ...old.sessions] });
    heldFiles.add(transcripts[0]);
    sakanaAppRunning = true;
    statPaths.length = 0;

    const shown = await scanTwice(roots);
    expect(shown.views.map((v) => [v.id, v.project, v.state])).toEqual([[`sk/sakana/${sessionId}.jsonl`, "sakana-app", "working"]]);
    expect(jumpPidOf(shown.views[0].id)).toBeUndefined();
    expect(statPaths).not.toContain(old.transcripts[0]);

    // A failed read of sessions.db lists the sessions read last, so the bird stays
    sakanaDbs.set(dbPath, { sessions: [], unreadable: true });
    expect((await scanTwice(roots)).views.map((v) => v.id)).toEqual([`sk/sakana/${sessionId}.jsonl`]);
    sakanaDbs.set(dbPath, { sessions });

    heldFiles.delete(transcripts[0]);
    expect((await scanTwice(roots)).views).toEqual([]);
    sakanaAppRunning = false;
  });

  test("Sakana Code: where open files can't be listed per process (Windows), a transcript open only in the desktop app is still found", async () => {
    const cwd = workDir("sakana-win");
    const sessionId = "20261215040000-0badc0de";
    const { transcripts, roots } = sakanaFixture("sk-win", cwd, [sessionId]);
    heldFiles.add(transcripts[0]);
    sakanaAppRunning = true;
    programFilesListable = false;
    heldFileCalls.length = 0;

    const shown = await scanTwice(roots);
    expect(shown.views.map((v) => [v.id, v.project, v.state])).toEqual([[`sk-win/sakana/${sessionId}.jsonl`, "sakana-win", "working"]]);
    expect(heldFileCalls.flat()).toContain(transcripts[0]);

    heldFiles.delete(transcripts[0]);
    expect((await scanTwice(roots)).views).toEqual([]);
    programFilesListable = true;
    sakanaAppRunning = false;
  });

  test("Sakana Code: a CLI session in the process's cwd is a bird with its pid, and is removed two reads after it ends", async () => {
    const cwd = workDir("sakana-cli");
    const sessionId = "20261215020000-5678abcd";
    const { roots } = sakanaFixture("sk-cli", cwd, [sessionId]);
    const proc = startAgent("/opt/homebrew/bin/sakana", cwd);

    const shown = await scanTwice(roots);
    expect(shown.views.map((v) => [v.id, v.project, v.state])).toEqual([[`sk-cli/sakana/${sessionId}.jsonl`, "sakana-cli", "working"]]);
    expect(jumpPidOf(shown.views[0].id)).toBe(proc.pid!);

    await stop(proc);
    expect((await scanSessions(roots)).views.length).toBe(1);
    expect((await scanSessions(roots)).views).toEqual([]);
  });

  test("Sakana Code: with no Sakana process and no bird, no transcript is looked at and no file is asked about", async () => {
    const cwd = workDir("sakana-idle");
    const { transcripts, roots } = sakanaFixture("sk-idle", cwd, ["20261215030000-9abcdef0", "20261215030001-9abcdef1"]);
    // Open, but by no Sakana process: nothing of the agent runs, so it isn't asked about
    heldFiles.add(transcripts[0]);
    statPaths.length = 0;
    heldFileCalls.length = 0;
    programFileCalls.length = 0;

    expect((await scanTwice(roots)).views).toEqual([]);
    expect(statPaths.filter((p) => transcripts.includes(p))).toEqual([]);
    expect(heldFileCalls.flat().filter((p) => transcripts.includes(p))).toEqual([]);
    expect(programFileCalls.every((c) => c.pids.length === 0)).toBe(true);
    heldFiles.delete(transcripts[0]);
  });

  test("OpenCode: a session in the process's cwd is a bird with its pid, and is removed two reads after it ends", async () => {
    const cwd = workDir("oc-app");
    const home = path.join(base, "opencode");
    fs.mkdirSync(home, { recursive: true });
    const now = Date.now();
    openCodeDbs.set(path.join(home, "opencode.db"), {
      sessions: [
        { id: "ses_live", directory: cwd, parentId: null, timeCreated: now, lastWriteAt: now },
        { id: "ses_sub", directory: cwd, parentId: "ses_live", timeCreated: now, lastWriteAt: now },
        { id: "ses_yesterday", directory: cwd, parentId: null, timeCreated: now - 86_400_000, lastWriteAt: now - 86_400_000 },
      ],
      tails: new Map([
        ["ses_live", [
          { id: "m1", timeCreated: now - 500, timeUpdated: now - 500, data: { role: "user", time: { created: now - 500 } }, parts: [{ type: "text", text: { head: "hi", tail: "hi" } }] },
          { id: "m2", timeCreated: now - 400, timeUpdated: now, data: { role: "assistant", finish: "stop", time: { created: now - 400, completed: now } }, parts: [{ type: "text", text: { head: "Hello.", tail: "Hello." } }] },
        ]],
      ]),
    });
    const roots = [rootOf("oc", "opencode", home)];
    const proc = startAgent("/opt/homebrew/bin/opencode", cwd);

    const shown = await scanTwice(roots);
    expect(shown.views.map((v) => [v.id, v.project, v.state])).toEqual([["oc/opencode/ses_live", "oc-app", "working"]]);
    expect(jumpPidOf("oc/opencode/ses_live")).toBe(proc.pid!);
    // Clicking the bird jumps to that pid (focus_pid); the subagent and yesterday's session have no bird to click
    expect(focusTargetOf("oc/opencode/ses_live", roots)).toEqual({ kind: "pid", pid: proc.pid! });
    focusCalls.length = 0;
    await focusSession("oc/opencode/ses_live", roots);
    expect(focusCalls).toEqual([`pid=${proc.pid}+app`]);

    await stop(proc);
    expect((await scanSessions(roots)).views.length).toBe(1);
    expect((await scanSessions(roots)).views).toEqual([]);
    // Once the process is gone there is nothing to jump to
    expect(focusTargetOf("oc/opencode/ses_live", roots)).toBeNull();
  });

  test("Cursor CLI: the project folder is found from the process's cwd; nothing is removed on a read where ps failed", async () => {
    const cwd = workDir("cursor-app");
    const slug = cwd.replace(/[^A-Za-z0-9]/g, "-").replace(/^-+/, "");
    const id = "61a18a76-2dcd-4e2b-afd0-4a7c488bc1e4";
    const dir = path.join(base, "cursor", "projects", slug, "agent-transcripts", id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${id}.jsonl`),
      line({ role: "user", message: { content: [{ type: "text", text: "hi" }] } }) +
        line({ role: "assistant", message: { content: [{ type: "text", text: "Hello." }] } }) +
        line({ type: "turn_ended", status: "success" }),
    );
    const roots = [rootOf("cu", "cursor", path.join(base, "cursor", "projects"))];
    const proc = startAgent(
      "/Users/me/.local/share/cursor-agent/versions/2025.09.18-7ae6800/node --use-system-ca /Users/me/.local/share/cursor-agent/versions/2025.09.18-7ae6800/index.js",
      cwd,
    );

    const shown = await scanTwice(roots);
    expect(shown.views.map((v) => [v.project, v.cwd])).toEqual([["cursor-app", cwd]]);
    expect(jumpPidOf(shown.views[0].id)).toBe(proc.pid!);

    await stop(proc);
    psFails = true;
    expect((await scanTwice(roots)).views.length).toBe(1);
    psFails = false;
    expect((await scanSessions(roots)).views.length).toBe(1);
    expect((await scanSessions(roots)).views).toEqual([]);
  });

  test("Cursor CLI 2026.10.18: the session's process is a bird; the worker-server it leaves behind is not", async () => {
    // A cwd with a run of symbols: Cursor's folder name has one "-" for it
    const cwd = workDir("cu_.next");
    const slug = cursorProjectSlug(cwd);
    expect(slug.endsWith("-work-cu-next")).toBe(true);
    const id = "b0f9ecf2-2f0a-4ceb-9305-5ef778ead769";
    const dir = path.join(base, "cursor", "projects", slug, "agent-transcripts", id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${id}.jsonl`),
      line({ role: "user", message: { content: [{ type: "text", text: "<timestamp>Tuesday, Oct 20, 2026, 8:59 AM (UTC+9)</timestamp>\n<user_query>\nhi\n</user_query>" }] } }) +
        line({ role: "assistant", message: { content: [{ type: "text", text: "Hello.\n\n[REDACTED]" }] } }) +
        line({ type: "turn_ended", status: "success" }),
    );
    const roots = [rootOf("cu", "cursor", path.join(base, "cursor", "projects"))];
    const version = "/Users/me/.local/share/cursor-agent/versions/2026.10.18-ea085cb";
    // Started by the name `agent`: argv[0] is that name, not cursor-agent
    const proc = startAgent(`/Users/me/.local/bin/agent --use-system-ca ${version}/index.js`, cwd);
    const worker = startAgent(`${version}/node ${version}/index.js worker-server`, cwd);

    const shown = await scanTwice(roots);
    expect(shown.views.map((v) => [v.project, v.cwd])).toEqual([["cu_.next", cwd]]);
    expect(jumpPidOf(shown.views[0].id)).toBe(proc.pid!);

    // Quitting cursor-agent leaves the worker-server running in the same cwd; the bird still goes away
    await stop(proc);
    expect((await scanTwice(roots)).views).toEqual([]);
    await stop(worker);
  });

  test("Copilot CLI and Gemini CLI: sessions written since the process started are birds", async () => {
    const cwd = workDir("cli-app");
    const copilotDir = path.join(base, "copilot", "session-state", "8abb87fa-4187-49e0-ba62-ded536d9ba99");
    fs.mkdirSync(copilotDir, { recursive: true });
    fs.writeFileSync(
      path.join(copilotDir, "events.jsonl"),
      line({ type: "session.start", data: { sessionId: "8abb", context: { cwd } }, id: "e1", timestamp: iso(0), parentId: null }) +
        line({ type: "user.message", data: { content: "hi" }, id: "e2", timestamp: iso(0), parentId: "e1" }),
    );
    const geminiHome = path.join(base, "gemini");
    const chats = path.join(geminiHome, "tmp", "cli-app", "chats");
    fs.mkdirSync(chats, { recursive: true });
    fs.writeFileSync(path.join(geminiHome, "projects.json"), JSON.stringify({ projects: { [cwd]: "cli-app" } }));
    fs.writeFileSync(
      path.join(chats, "session-2026-10-18T01-00-1b9d6bcd.jsonl"),
      line({ sessionId: "1b9d", projectHash: "x", startTime: iso(0), lastUpdated: iso(0) }) +
        line({ id: "m1", timestamp: iso(0), type: "user", content: [{ text: "hi" }] }),
    );
    const roots = [
      rootOf("cp", "copilot", path.join(base, "copilot", "session-state")),
      rootOf("ge", "gemini", path.join(geminiHome, "tmp")),
    ];
    const copilot = startAgent("node /opt/homebrew/bin/copilot", cwd);
    const gemini = startAgent("node --no-warnings /opt/homebrew/bin/gemini", cwd);

    const shown = await scanTwice(roots);
    expect(shown.views.map((v) => [v.id.split("/")[1], v.project]).sort()).toEqual([
      // The same project seen from two watched folders gets the folder's label, as for Claude Code and Codex
      ["copilot", "cli-app (cp)"],
      ["gemini", "cli-app (ge)"],
    ]);
    expect(jumpPidOf(shown.views.find((v) => v.id.startsWith("cp/"))!.id)).toBe(copilot.pid!);
    expect(jumpPidOf(shown.views.find((v) => v.id.startsWith("ge/"))!.id)).toBe(gemini.pid!);

    await stop(copilot);
    await stop(gemini);
    expect((await scanTwice(roots)).views).toEqual([]);
  });

  test("Qwen Code: the pid comes from <sessionId>.runtime.json, which stays after qwen exits", async () => {
    const chats = path.join(base, "qwen", "projects", "-work-qwen-app", "chats");
    fs.mkdirSync(chats, { recursive: true });
    const sid = "0d6f3c1e-1111-4000-8000-000000000001";
    fs.writeFileSync(
      path.join(chats, `${sid}.jsonl`),
      line({ uuid: "u1", parentUuid: null, sessionId: sid, timestamp: iso(MIN), type: "user", cwd: "/work/qwen-app", version: "0.15.0", message: { role: "user", parts: [{ text: "hi" }] } }) +
        line({ uuid: "u2", parentUuid: "u1", sessionId: sid, timestamp: iso(MIN - 1000), type: "assistant", cwd: "/work/qwen-app", version: "0.15.0", message: { role: "model", parts: [{ text: "Hello." }] } }),
    );
    const proc = startProcess();
    fs.writeFileSync(
      path.join(chats, `${sid}.runtime.json`),
      JSON.stringify({ schema_version: 1, pid: proc.pid, session_id: sid, work_dir: "/work/qwen-app", hostname: "h", started_at: 1, qwen_version: "0.15.0" }),
    );
    const roots = [rootOf("qw", "qwen", path.join(base, "qwen", "projects"))];

    const shown = await scanTwice(roots);
    expect(shown.views.map((v) => [v.project, v.state])).toEqual([["qwen-app", "done"]]);
    expect(jumpPidOf(shown.views[0].id)).toBe(proc.pid!);

    await stop(proc);
    expect((await scanTwice(roots)).views).toEqual([]);
  });
});

describe("a build without the Requests tab reads nothing for it", () => {
  // bun test runs as a released build does: REQUESTS_ENABLED is false (lib/requests-enabled.ts). The scene has all that
  // the tab reads: a typed prompt, a message sent to a linked session, and another agent's user event
  test("no typed message is kept, and no view carries typed messages or the first messages sent", async () => {
    const config = path.join(base, "requests-off");
    const proj = path.join(config, "projects", "-tmp-requests-off");
    fs.mkdirSync(proj, { recursive: true });
    const hubId = "77777777-0000-4000-8000-000000000001";
    const workerId = "77777777-0000-4000-8000-000000000002";
    const at = (msAgo: number, o: object) => line({ timestamp: iso(msAgo), cwd: "/tmp/requests-off", ...o });
    fs.writeFileSync(
      path.join(proj, `${hubId}.jsonl`),
      at(3 * MIN, { type: "user", sessionId: hubId, turnOrigin: "human", origin: { kind: "human" }, message: { role: "user", content: "build the page" } }) +
        at(2 * MIN, {
          type: "assistant",
          sessionId: hubId,
          message: { content: [{ type: "tool_use", id: "s1", name: "SendMessage", input: { to: "worker", message: "build it" } }] },
        }) +
        at(2 * MIN - 1000, { type: "user", sessionId: hubId, message: { content: [{ type: "tool_result", tool_use_id: "s1", content: "sent" }] } }) +
        at(MIN, { type: "assistant", sessionId: hubId, message: { content: [{ type: "text", text: "Sent." }] } }),
    );
    fs.writeFileSync(
      path.join(proj, `${workerId}.jsonl`),
      at(2 * MIN, { type: "user", sessionId: workerId, turnOrigin: "peer", isMeta: true, message: { role: "user", content: "build it" } }) +
        at(MIN, { type: "assistant", sessionId: workerId, message: { content: [{ type: "text", text: "Built." }] } }),
    );
    liveOverride.set(config, {
      sessions: [
        { pid: 1, sessionId: hubId, status: "idle", name: "hub", startedAt: Date.now() - 60 * MIN },
        { pid: 2, sessionId: workerId, status: "idle", name: "worker", startedAt: Date.now() - 10 * MIN },
      ],
      reliable: true,
    });
    const qwenProjects = path.join(base, "requests-off-qwen", "projects");
    const chats = path.join(qwenProjects, "-work-q", "chats");
    fs.mkdirSync(chats, { recursive: true });
    const qid = "0d6f3c1e-2222-4000-8000-000000000001";
    fs.writeFileSync(
      path.join(chats, `${qid}.jsonl`),
      line({ uuid: "u1", parentUuid: null, sessionId: qid, timestamp: iso(MIN), type: "user", cwd: "/work/q", version: "0.15.0", message: { role: "user", parts: [{ text: "fix the login" }] } }) +
        line({ uuid: "u2", parentUuid: "u1", sessionId: qid, timestamp: iso(MIN - 1000), type: "assistant", cwd: "/work/q", version: "0.15.0", message: { role: "model", parts: [{ text: "Fixed." }] } }),
    );
    const proc = startProcess();
    fs.writeFileSync(
      path.join(chats, `${qid}.runtime.json`),
      JSON.stringify({ schema_version: 1, pid: proc.pid, session_id: qid, work_dir: "/work/q", hostname: "h", started_at: 1, qwen_version: "0.15.0" }),
    );
    const roots = [rootOf("requests-off", "claude", path.join(config, "projects")), rootOf("requests-off-qwen", "qwen", qwenProjects)];

    const { views } = await scanSessions(roots);
    const hub = views.find((v) => v.id.endsWith(`${hubId}.jsonl`));
    // What makes the check mean something: the hub is linked to the worker, and the other agent's session is shown
    expect(hub?.peers?.map((p) => p.sessionId)).toContain(workerId);
    expect(views.some((v) => v.id.endsWith(`${qid}.jsonl`))).toBe(true);
    for (const v of views) {
      expect(v.typedMessages).toBeUndefined();
      expect(v.linkFirstMessages).toBeUndefined();
    }
    expect([...typedCache.keys()]).toEqual([]);
    for (const [id, { tail }] of tailCache) expect(tail.typed, id).toBeUndefined();
    await stop(proc);
  });
});

// Close requests (docs/design/close-requests.md "The steps the page takes"): a deciding session with no bird whose transcript is in a
// watched folder counts as closed, even when this run never saw its bird
describe("close requests: deciders whose transcript is watched", () => {
  test("a Claude Code transcript and a Codex user thread with no process are; a Codex child isn't, and its parent is remembered", async () => {
    const { scanState } = await import("../src/lib/session-store.ts");
    const { deciderKey } = await import("../src/lib/watched-deciders.ts");
    const { codexParentOf } = await import("../src/lib/codex-rollout.ts");
    const sid = "77777777-0000-4000-8000-0000000000c1";
    const fx = claudeFixture("close-decider", sid, 2 * MIN);
    const codexDir = path.join(base, "codex-close-decider");
    const pad = (n: number) => String(n).padStart(2, "0");
    const d = new Date();
    const day = path.join(codexDir, "sessions", `${d.getFullYear()}`, pad(d.getMonth() + 1), pad(d.getDate()));
    fs.mkdirSync(day, { recursive: true });
    const h = Date.now().toString(16).padStart(12, "0");
    const thread = `${h.slice(0, 8)}-${h.slice(8, 12)}-7abc-8def-0000000000c2`;
    const child = `${h.slice(0, 8)}-${h.slice(8, 12)}-7abc-8def-0000000000c3`;
    const meta = (id: string, payload: object) => line({ timestamp: iso(0), type: "session_meta", payload: { id, cwd: "/tmp/x", ...payload } });
    fs.writeFileSync(path.join(day, `rollout-x-${thread}.jsonl`), meta(thread, { thread_source: "user" }));
    fs.writeFileSync(
      path.join(day, `rollout-x-${child}.jsonl`),
      meta(child, { thread_source: "subagent", source: { subagent: { thread_spawn: { parent_thread_id: thread } } } }),
    );
    const roots = [...fx.roots, rootOf("cx-close", "codex", path.join(codexDir, "sessions"))];
    const unwatched = "77777777-0000-4000-8000-0000000000c4";
    scanState.askedDeciders = new Set([
      deciderKey("claude", sid),
      deciderKey("codex", thread),
      deciderKey("codex", child),
      deciderKey("claude", unwatched),
    ]);
    try {
      expect((await scanSessions(roots)).views).toEqual([]);
      expect([...scanState.watchedDeciders].sort()).toEqual([deciderKey("claude", sid), deciderKey("codex", thread)].sort());
      expect(codexParentOf(child)).toBe(thread);
    } finally {
      scanState.askedDeciders = new Set();
    }
  });
});
