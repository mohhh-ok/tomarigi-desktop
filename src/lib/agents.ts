// The agents whose sessions are shown as birds (docs/design/agents.md "Agents"). Each agent is one adapter here: its
// standard folder, how its sessions are listed under a watched folder, how each is read into the shared TailInfo,
// and whether its process is alive (with the pid used for jumping). lib/sessions.ts walks the watched folders
// through these, and everything after the listing (state, events, views) doesn't know which agent a session is
import { invoke } from "@tauri-apps/api/core";
import { NativeDirectoryHandle, NativeFile, NativeFileHandle } from "./native-fs";
import type { RootEntry } from "./settings-store";
import type { LiveFoundEntry, LiveSession } from "./session-types";
import { knownTranscriptIds, listedRootIds, scanState, sideChatByHostId, transcriptAppearedAt } from "./session-store";
import { askSideChats, forgetSideChats, hostIdOfTranscript, hostIdsToAsk, isSideChat } from "./side-chats";
import { codexDirOf, configDirOf, inNeverSeenGrace, sessionIdOfViewId } from "./session-liveness";
import { codexSessionsDir, codexThreadIdOf, fileAt, findCodexRollout, forgetEndedRollouts, rememberCodexParent, type CodexRollout } from "./codex-rollout";
import { readCodexTailCached, readTailCached, readTailCachedWith } from "./session-tail";
import { CodexChildren } from "./codex-children";
import { scanChicks } from "./session-chicks";
import {
  earliestStart,
  matchSessionsToProcesses,
  matchThreadsToProcesses,
  uuidV7Time,
  programNamed,
  programOf,
  basenameOf,
  heldFilesByApp,
  type AgentProcess,
  type AgentProcessScan,
} from "./agent-processes";
import { parseQwenRuntime, readQwenTail } from "./qwen-transcript";
import { readCopilotStartCwd, readCopilotTail } from "./copilot-transcript";
import { geminiProjectRoot, readGeminiTail } from "./gemini-transcript";
import { parseOpenCodeMessages, type OpenCodeMessage, type OpenCodeSession } from "./opencode-transcript";
import { cursorProjectSlug, forgetCursorFile, readCursorTail } from "./cursor-transcript";
import { readSakanaTail } from "./sakana-transcript";
import {
  CHATGPT_APP_BUNDLE_ID,
  DOT_STATUS_PATH,
  DotLaunch,
  DotStatusReader,
  dayFoldersSince,
  dotTail,
  pidOfLogFile,
  type DotLine,
} from "./chatgpt-dots";
import type { TailInfo } from "./transcript";
import { basename, isAbsolutePath, parentDir, pathKey, trimSeparators } from "./paths";
import { REPORT_AGENT_NAMES } from "./agent-names";
import { THIS_APP } from "./this-app";

export type AgentKind = "claude" | "codex" | "qwen" | "copilot" | "gemini" | "opencode" | "cursor" | "sakana" | "chatgpt-dot";

/** What one scan shares between the adapters while walking the watched folders */
export interface ScanListing {
  now: number;
  found: LiveFoundEntry[];
  // ids of sessions whose tail was read but which are not shown (kept in tailCache)
  skippedIds: Set<string>;
  nextContinuedFrom: Map<string, string>;
  // Claude Code's live sessions, also used for watching links
  liveSessions: LiveSession[];
  // ps + lsof for the agents without a pid file, run at most once per scan
  processes(kind: AgentKind): Promise<AgentProcessScan>;
}

export interface AgentAdapter {
  kind: AgentKind;
  label: string; // the agent's name: the label of its default watched folder and of its choice in the add dialog
  home: string; // the standard watched folder, relative to the home directory
  // For agents without a pid file: whether a ps command line is this agent's process
  matchesProcess?: (argv: string[]) => boolean;
  // Loads what liveness needs for all watched folders of this agent, once per scan before listing
  prepare?(roots: RootEntry[], listing: ScanListing): Promise<unknown>;
  // Pushes this folder's candidate sessions into listing.found, each with live and pid decided
  list(root: RootEntry, listing: ScanListing, prepared: unknown): Promise<void>;
  // After every folder was listed and liveness settled
  finish?(roots: RootEntry[], prepared: unknown): void;
}

// ---- Claude Code ----

interface ClaudePrepared {
  presentConfigDirs: Set<string>;
  unreliableConfigDirs: Set<string>;
  pidBySessionId: Map<string, number>;
  /** Every live session by its transcript's id, side chats included (isSideChat reads their desktop ids) */
  liveBySessionId: Map<string, LiveSession>;
}

const claude: AgentAdapter = {
  kind: "claude",
  label: REPORT_AGENT_NAMES.claude,
  home: ".claude/projects",
  async prepare(roots, listing): Promise<ClaudePrepared> {
    const configDirs = new Set(roots.map(configDirOf));
    const scans = await Promise.all(
      [...configDirs].map(async (configDir) => {
        const scan = await invoke<{ present: boolean; sessions: LiveSession[]; reliable: boolean }>("live_sessions", {
          configDir,
          // A failed call says nothing about the folder: treat it as present but unreliable so shown birds stay
        }).catch(() => ({ present: true, sessions: [] as LiveSession[], reliable: false }));
        return { configDir, ...scan };
      }),
    );
    const live = scans.flatMap((s) => s.sessions);
    // Side chats of the Claude desktop app appear nowhere (docs/design/side-chats-and-forks.md "Side chats and forked sessions of the Claude
    // desktop app"): their records are read once, and they are kept out of the live sessions the watching links are
    // matched against, so no session is linked to one or watches one
    await askSideChats(hostIdsToAsk(live, sideChatByHostId));
    const liveBySessionId = new Map(live.map((l) => [l.sessionId, l] as const));
    listing.liveSessions.push(...live.filter((l) => !isSideChat(l.sessionId, liveBySessionId, sideChatByHostId)));
    return {
      presentConfigDirs: new Set(scans.filter((s) => s.present).map((s) => s.configDir)),
      // Reads where ps failed or sessions/*.json had an unreadable file. Birds are not removed based on this read
      unreliableConfigDirs: new Set(scans.filter((s) => !s.reliable).map((s) => s.configDir)),
      pidBySessionId: new Map(scans.flatMap((s) => s.sessions.map((l) => [l.sessionId, l.pid] as const))),
      liveBySessionId,
    };
  },
  async list(root, { now, found, skippedIds, nextContinuedFrom }, prepared) {
    const { presentConfigDirs, unreliableConfigDirs, pidBySessionId, liveBySessionId } = prepared as ClaudePrepared;
    const configDir = configDirOf(root);
    // Older Claude Code without <config>/sessions: there is no pid to check, so no birds
    if (!presentConfigDirs.has(configDir)) return;
    const firstListing = !listedRootIds.has(root.id);
    for await (const entry of root.handle.values()) {
      if (entry.kind !== "directory") continue;
      const projectDir = entry as NativeDirectoryHandle;
      for await (const child of projectDir.values()) {
        if (child.kind !== "file" || !child.name.endsWith(".jsonl")) continue;
        const file = await (child as NativeFileHandle).getFile();
        const id = `${root.id}/${projectDir.name}/${child.name}`;
        const sessionId = child.name.slice(0, -".jsonl".length);
        if (!knownTranscriptIds.has(id)) {
          knownTranscriptIds.add(id);
          if (!firstListing) transcriptAppearedAt.set(id, now);
        }
        const pid = pidBySessionId.get(sessionId);
        // Candidates: the process is alive, the bird is already shown (it goes through the miss count in settleLiveness),
        // or the transcript appeared within NEVER_SEEN_GRACE_MS (the sessions file can lag behind it).
        // However long ago the transcript was written doesn't matter
        if (pid === undefined && !scanState.trackedIds.has(id) && !inNeverSeenGrace(id, now)) continue;
        // A side chat of the Claude desktop app: no bird, no state, no event, no summary, no concierge fact, so its tail
        // isn't even read. A new transcript whose process isn't seen yet is asked about by its own id first, so a side
        // chat whose sessions/<pid>.json lags its transcript is dropped on its first load too
        if (pid === undefined && !scanState.trackedIds.has(id) && !sideChatByHostId.has(hostIdOfTranscript(sessionId))) {
          await askSideChats([hostIdOfTranscript(sessionId)]);
        }
        if (isSideChat(sessionId, liveBySessionId, sideChatByHostId)) {
          // A bird shown before its record was read leaves with no event; its Recent activity rows go too
          forgetSideChats(new Set([id]));
          continue;
        }
        // The completion check for chicks (subagents) treats the parent ledger (chickSignals in the parent
        // tail) as the source of truth, so read the parent's tail before scanChicks (see the isChick comment
        // in deriveState). The tail read here is reused when building withTail (displayNames) (to compute cwd/base
        // name), so it isn't read twice
        // Only the session's own lines: a forked transcript starts with its parent's lines (isForeignLine)
        const tail = await readTailCached(id, file, { ownSessionId: sessionId });
        // `claude -p` (entrypoint "sdk-cli") is out of scope for tomarigi (no birds, no events).
        // Most are started in the background by Claude Code as a command; neither child nor parent keeps the
        // other's id, so they can't be tied to a parent reliably (cwd is the launch directory too, with no
        // parent in the same directory). The launching parent's done is handled by background task
        // suppression (deriveDoneEvent). A `claude -p` typed by hand prints its result in that terminal,
        // so there is little need to watch it
        if (tail.entrypoint === "sdk-cli") {
          skippedIds.add(id);
          continue;
        }
        // Handed over to another session (TailInfo.continuedIn). The new session has its own transcript and
        // bird; the old process may stay alive, but this conversation no longer moves here
        if (tail.continuedIn) {
          nextContinuedFrom.set(tail.continuedIn, sessionIdOfViewId(id));
          skippedIds.add(id);
          continue;
        }
        const chicks = await scanChicks(projectDir, child.name, id, now, tail.chickSignals, file);
        found.push({
          agent: "claude",
          rootId: root.id,
          rootLabel: root.label,
          slug: projectDir.name,
          file,
          id,
          tail,
          chicks,
          live: pid !== undefined ? true : unreliableConfigDirs.has(configDir) ? undefined : false,
          pid,
        });
      }
    }
    // Only a listing that got through the whole folder counts (a failed one would make its unlisted files look
    // new on the next listing)
    listedRootIds.add(root.id);
  },
};

// ---- Codex ----

interface CodexPrepared {
  threadsByCodexDir: Map<string, Map<string, CodexLock>>; // threadId → who holds its lock
  unreliableCodexDirs: Set<string>;
}

// shared: the holder is the codex app-server that TUIs share (live_codex_threads in Rust), not the TUI itself
interface CodexLock {
  pid: number;
  shared: boolean;
}

const childrenByRoot = new Map<string, CodexChildren>();
const codex: AgentAdapter = {
  kind: "codex",
  label: REPORT_AGENT_NAMES.codex,
  home: ".codex/sessions",
  // The TUIs (and `codex exec`); the shared `codex app-server` has no tty and isn't one of them
  matchesProcess: (argv) => {
    const separator = argv.indexOf("--");
    return programNamed("codex")(argv) && !argv.slice(0, separator < 0 ? argv.length : separator).includes("app-server");
  },
  // Codex threads whose process is alive, per <codex dir> (live_codex_threads in Rust: which
  // thread-writer-locks/<threadId>.lock files some process has open). unreliableCodexDirs are reads where lsof failed
  async prepare(roots): Promise<CodexPrepared> {
    const codexDirs = new Set(roots.map(codexDirOf));
    const scans = await Promise.all(
      [...codexDirs].map(async (codexDir) => {
        const scan = await invoke<{ threads: ({ threadId: string } & CodexLock)[]; reliable: boolean }>(
          "live_codex_threads",
          { codexDir },
        ).catch(() => ({ threads: [], reliable: false }));
        return { codexDir, ...scan };
      }),
    );
    return {
      threadsByCodexDir: new Map(
        scans.map((s) => [s.codexDir, new Map(s.threads.map((t) => [t.threadId, { pid: t.pid, shared: t.shared }]))]),
      ),
      unreliableCodexDirs: new Set(scans.filter((s) => !s.reliable).map((s) => s.codexDir)),
    };
  },
  /** Lists the rollouts of live (or already shown) threads of a Codex watched folder */
  async list(root, listing, prepared) {
    const { found, skippedIds } = listing;
    const { threadsByCodexDir, unreliableCodexDirs } = prepared as CodexPrepared;
    const codexDir = codexDirOf(root);
    const threads = threadsByCodexDir.get(codexDir) ?? new Map<string, CodexLock>();
    const sessionsDir = await codexSessionsDir(root.handle);
    if (!sessionsDir) return;
    // Rollouts of live threads (however old), plus birds already shown so they go through the miss count
    const rollouts = new Map<string, CodexRollout>(); // key: path
    const withoutRollout: string[] = [];
    for (const [threadId, lock] of threads) {
      const rollout = await findCodexRollout(root.id, sessionsDir, threadId);
      if (rollout) rollouts.set(rollout.path, rollout);
      else if (lock.shared) withoutRollout.push(threadId);
    }
    const prefix = `${root.id}/codex/`;
    for (const trackedId of scanState.trackedIds) {
      if (!trackedId.startsWith(prefix)) continue;
      const path = trackedId.slice(prefix.length);
      if (rollouts.has(path)) continue;
      const file = await fileAt(sessionsDir, path);
      if (file) rollouts.set(path, { file, path });
    }
    const rows: { id: string; file: NativeFile; tail: TailInfo; threadId: string; lock: CodexLock | undefined }[] = [];
    for (const { file, path } of rollouts.values()) {
      const threadId = codexThreadIdOf(file.name);
      if (!threadId) continue;
      const id = `${prefix}${path}`;
      const tail = await readCodexTailCached(id, file);
      // Internal rollouts (subagents, guardian reviews, and future non-user sources) can
      // complete repeatedly while the parent is still working. Treating them as independent
      // sessions duplicates birds and emits false done events. Older rollouts may not have
      // thread_source, so keep those for backward compatibility and reject only explicit
      // non-user sources.
      if (tail.threadSource !== undefined && tail.threadSource !== "user") {
        if (tail.parentThreadId) rememberCodexParent(threadId, tail.parentThreadId);
        skippedIds.add(id);
        continue;
      }
      rows.push({ id, file, tail, threadId, lock: threads.get(threadId) });
    }
    // Locks held by the shared app-server stay held after their TUI exits: those threads are alive only while a TUI
    // in their cwd is (matchThreadsToProcesses), and the TUI is where a click jumps to
    const shared = rows.filter((r) => r.lock?.shared);
    const tuis = shared.length > 0 ? await listing.processes("codex") : { processes: [], reliable: true };
    const ownLocks = new Set([...threads.values()].filter((l) => !l.shared).map((l) => l.pid));
    const live = tuis.processes.filter((p) => !ownLocks.has(p.pid));
    if (shared.length && tuis.reliable) rememberCodexTuis(live, listing.now);
    const emptyPrompts = new Set<number>();
    const markers = new NativeDirectoryHandle(`${codexDir}/tui-thread-reference-capabilities`);
    // Process starts are rounded down to seconds. Allow two seconds for startup plus the partial second.
    const atStartup = (p: AgentProcess, created?: number) =>
      p.startedAt !== undefined && created !== undefined && created >= p.startedAt && created - p.startedAt < 3_000;
    for (const id of withoutRollout) {
      const created = uuidV7Time(id);
      if (created === undefined || !/^[a-f0-9-]+$/i.test(id)) continue;
      // The marker has no cwd. A simultaneous launch in another folder is ambiguous too.
      const possible = live.filter(p => atStartup(p, created));
      if (possible.length !== 1) continue;
      const terminal = possible[0];
      if (shared.some(r => r.tail.cwd === terminal.cwd && atStartup(terminal, uuidV7Time(r.threadId)))) continue;
      if (await markers.getFileHandle(id).catch(() => undefined)) emptyPrompts.add(terminal.pid);
    }
    const matches = matchThreadsToProcesses(
      shared.map((r) => ({
        id: r.id, key: r.tail.cwd, writtenAt: r.file.lastModified,
        createdAt: uuidV7Time(r.threadId), previousPid: scanState.jumpPids.get(r.id),
      })),
      [
        ...live.filter(p => !emptyPrompts.has(p.pid)).map((p) => ({ ...p, key: p.cwd, alive: true })),
        ...[...seenCodexTuis.values()]
          .filter((p) => !live.some((l) => l.pid === p.pid))
          .map((p) => ({ ...p, key: p.cwd, alive: false })),
      ],
    );
    const unreliable = unreliableCodexDirs.has(codexDir);
    const scanner = childrenByRoot.get(root.id) ?? new CodexChildren();
    childrenByRoot.set(root.id, scanner);
    const children = await scanner.scan(new Map(rows.map(r => [r.threadId, r.file])),
      async id => (await findCodexRollout(root.id, sessionsDir, id))?.file);
    for (const { id, file, tail, lock, threadId } of rows) {
      const cwd = tail.cwd;
      const match = lock?.shared ? matches.get(id) : undefined;
      // The app-server keeps an ended thread's lock: like a lock nobody holds, it only goes on for a bird on screen
      if (lock?.shared && !match && !scanState.trackedIds.has(id)) continue;
      const alive = lock?.shared
        ? match
          ? true
          : tuis.reliable
            ? false
            : undefined
        : lock !== undefined
          ? true
          : unreliable
            ? undefined
            : false;
      found.push({
        agent: "codex",
        rootId: root.id,
        rootLabel: root.label,
        slug: cwd ? `codex:${cwd}` : `codex:${file.name}`,
        file,
        id,
        tail: { ...tail, codexChild: children.get(threadId) },
        chicks: [],
        live: alive,
        pid: lock?.shared ? match?.pid : lock?.pid,
      });
    }
  },
  finish(roots, prepared) {
    const { threadsByCodexDir } = prepared as CodexPrepared;
    for (const id of childrenByRoot.keys()) if (!roots.some(r => r.id === id)) childrenByRoot.delete(id);
    forgetEndedRollouts(
      roots,
      new Map([...threadsByCodexDir].map(([dir, threads]) => [dir, new Set(threads.keys())])),
    );
  },
};

// Codex TUIs seen alive (pid → start and cwd), kept after they exit so a thread created after a TUI started ends
// with that TUI instead of moving to an older one in the same cwd
const seenCodexTuis = new Map<number, AgentProcess & { lastSeenAt: number; firstMissingAt?: number }>();
const MAX_SEEN_CODEX_TUIS = 64;

function rememberCodexTuis(processes: AgentProcess[], now: number): void {
  for (const p of seenCodexTuis.values()) {
    if (!processes.some((live) => live.pid === p.pid)) p.firstMissingAt ??= now;
  }
  for (const p of processes) {
    seenCodexTuis.delete(p.pid);
    seenCodexTuis.set(p.pid, { ...p, lastSeenAt: now });
  }
  for (const pid of [...seenCodexTuis.keys()].slice(0, Math.max(0, seenCodexTuis.size - MAX_SEEN_CODEX_TUIS))) {
    seenCodexTuis.delete(pid);
  }
}

// ---- Qwen Code: pid from <sessionId>.runtime.json ----

const qwen: AgentAdapter = {
  kind: "qwen",
  label: "Qwen Code",
  home: ".qwen/projects",
  async list(root, { found }) {
    const sessions: { id: string; file: NativeFile; pid?: number; workDir?: string }[] = [];
    for await (const project of root.handle.values()) {
      if (project.kind !== "directory") continue;
      let chats: NativeDirectoryHandle;
      try {
        chats = await project.getDirectoryHandle("chats");
      } catch {
        continue;
      }
      const runtimes = new Map<string, { pid: number; workDir?: string }>();
      const transcripts = new Map<string, NativeFile>();
      for await (const child of chats.values()) {
        if (child.kind !== "file") continue;
        if (child.name.endsWith(".runtime.json")) {
          const runtime = parseQwenRuntime(await (await child.getFile()).text());
          if (runtime) runtimes.set(runtime.sessionId, runtime);
        } else if (child.name.endsWith(".jsonl")) {
          transcripts.set(child.name.slice(0, -".jsonl".length), await child.getFile());
        }
      }
      for (const [sessionId, file] of transcripts) {
        const id = `${root.id}/qwen/${project.name}/${file.name}`;
        const runtime = runtimes.get(sessionId);
        if (!runtime && !scanState.trackedIds.has(id)) continue;
        sessions.push({ id, file, pid: runtime?.pid, workDir: runtime?.workDir });
      }
    }
    // The runtime file stays after qwen exits, so only pids that are running count
    const pids = [...new Set(sessions.flatMap((s) => (s.pid === undefined ? [] : [s.pid])))];
    const scan = await invoke<{ alive: number[]; reliable: boolean }>("alive_pids", { pids }).catch(() => ({
      alive: [] as number[],
      reliable: false,
    }));
    const alive = new Set(scan.alive);
    for (const s of sessions) {
      const isAlive = s.pid !== undefined && alive.has(s.pid);
      if (!isAlive && !scanState.trackedIds.has(s.id)) continue;
      const tail = await readTailCachedWith(s.id, s.file, readQwenTail);
      const cwd = tail.cwd ?? s.workDir;
      found.push(entryOf("qwen", root, s.id, s.file, { ...tail, cwd }, isAlive ? true : scan.reliable ? false : undefined, isAlive ? s.pid : undefined));
    }
  },
};

// ---- Agents matched by process and cwd ----

interface ProcessCandidate {
  id: string;
  file: NativeFile;
  writtenAt: number;
  // Compared with keyOf(process cwd)
  key: string | undefined;
  read(cwd: string | undefined): Promise<TailInfo>;
}

/**
 * Shared listing of agents without a pid file: the sessions written since this agent's processes started (plus
 * the birds already shown), matched to the processes by cwd (matchSessionsToProcesses)
 */
async function listByProcess(
  kind: AgentKind,
  root: RootEntry,
  listing: ScanListing,
  candidates: (since: number | undefined) => AsyncIterable<ProcessCandidate>,
  keyOf: (cwd: string) => string = (cwd) => cwd,
): Promise<void> {
  if (!(await hasWork(kind, root, listing))) return;
  const { processes, reliable } = await listing.processes(kind);
  const since = reliable ? earliestStart(processes) : undefined;
  const picked: ProcessCandidate[] = [];
  for await (const c of candidates(since)) {
    const tracked = scanState.trackedIds.has(c.id);
    if (!tracked && (since === undefined || c.writtenAt < since)) continue;
    picked.push(c);
  }
  const matches = matchSessionsToProcesses(
    picked.map((c) => ({ id: c.id, key: c.key, writtenAt: c.writtenAt })),
    processes.map((p: AgentProcess) => ({ ...p, key: keyOf(p.cwd) })),
  );
  for (const c of picked) {
    const match = matches.get(c.id);
    if (match) lastCwdById.set(c.id, match.cwd);
    const tail = await c.read(match?.cwd ?? lastCwdById.get(c.id));
    const live = match ? true : reliable ? false : undefined;
    listing.found.push(entryOf(kind, root, c.id, c.file, tail, live, match?.pid));
  }
}

/** No process of this agent and no bird of this folder on screen: nothing to list (the folder isn't walked) */
async function hasWork(kind: AgentKind, root: RootEntry, listing: ScanListing): Promise<boolean> {
  const { processes, reliable } = await listing.processes(kind);
  const prefix = `${root.id}/${kind}/`;
  return processes.length > 0 || !reliable || [...scanState.trackedIds].some((id) => id.startsWith(prefix));
}

// The cwd a session was last matched with (for agents whose transcript has no cwd), so the name stays while it ends
const lastCwdById = new Map<string, string>();

function entryOf(
  agent: AgentKind,
  root: RootEntry,
  id: string,
  file: NativeFile,
  tail: TailInfo,
  live: boolean | undefined,
  pid: number | undefined,
): LiveFoundEntry {
  return {
    agent,
    rootId: root.id,
    rootLabel: root.label,
    // Key of the per-project icon set, shared across watched folders (the same as Codex's `codex:<cwd>`)
    slug: `${agent}:${tail.cwd ?? id}`,
    file,
    id,
    tail,
    chicks: [],
    live,
    pid,
  };
}

async function* filesIn(dir: NativeDirectoryHandle): AsyncGenerator<NativeFile> {
  for await (const child of dir.values()) if (child.kind === "file") yield await child.getFile();
}

const copilotCwdCache = new Map<string, string | undefined>(); // events.jsonl path → cwd of session.start

const copilot: AgentAdapter = {
  kind: "copilot",
  label: "GitHub Copilot CLI",
  home: ".copilot/session-state",
  matchesProcess: programNamed("copilot"),
  async list(root, listing) {
    await listByProcess("copilot", root, listing, async function* (since) {
      for await (const dir of root.handle.values()) {
        if (dir.kind !== "directory") continue;
        let file: NativeFile;
        try {
          file = await (await dir.getFileHandle("events.jsonl")).getFile();
        } catch {
          continue;
        }
        const id = `${root.id}/copilot/${dir.name}/events.jsonl`;
        if (!scanState.trackedIds.has(id) && (since === undefined || file.lastModified < since)) continue;
        if (!copilotCwdCache.has(file.path)) copilotCwdCache.set(file.path, await readCopilotStartCwd(file));
        const startCwd = copilotCwdCache.get(file.path);
        const tail = await readTailCachedWith(id, file, (f) => readCopilotTail(f, startCwd));
        yield { id, file, writtenAt: file.lastModified, key: tail.cwd, read: async () => tail };
      }
    });
  },
};

const gemini: AgentAdapter = {
  kind: "gemini",
  label: "Gemini CLI",
  home: ".gemini/tmp",
  matchesProcess: programNamed("gemini"),
  async list(root, listing) {
    // ~/.gemini/projects.json maps each project folder to its slug under ~/.gemini/tmp
    const geminiDir = new NativeDirectoryHandle(basename(root.path) === "tmp" ? parentDir(root.path) : trimSeparators(root.path));
    const projectsJson = await geminiDir
      .getFileHandle("projects.json")
      .then(async (h) => (await h.getFile()).text())
      .catch(() => undefined);
    await listByProcess("gemini", root, listing, async function* (since) {
      for await (const slugDir of root.handle.values()) {
        if (slugDir.kind !== "directory") continue;
        let chats: NativeDirectoryHandle;
        try {
          chats = await slugDir.getDirectoryHandle("chats");
        } catch {
          continue;
        }
        let cwd: string | undefined;
        for await (const file of filesIn(chats)) {
          if (!file.name.startsWith("session-") || !file.name.endsWith(".jsonl")) continue;
          const id = `${root.id}/gemini/${slugDir.name}/${file.name}`;
          if (!scanState.trackedIds.has(id) && (since === undefined || file.lastModified < since)) continue;
          cwd ??= await geminiProjectRoot(slugDir, projectsJson);
          const tail = await readTailCachedWith(id, file, (f) => readGeminiTail(f, cwd));
          yield { id, file, writtenAt: file.lastModified, key: cwd, read: async () => tail };
        }
      }
    });
  },
};

/**
 * The sessions in an agent's SQLite database (session_db in Rust), or null when the database isn't there. A failed
 * read keeps the birds already shown: it lists the last sessions this root read reliably
 */
async function scanSessionDb<T>(
  command: string,
  dbPath: string,
  rootId: string,
  lastByRoot: Map<string, T[]>,
): Promise<T[] | null> {
  const scan = await invoke<{ present: boolean; sessions: T[]; reliable: boolean }>(command, { dbPath }).catch(() => ({
    present: true,
    sessions: [] as T[],
    reliable: false,
  }));
  if (!scan.present) return null;
  if (!scan.reliable) return lastByRoot.get(rootId) ?? [];
  lastByRoot.set(rootId, scan.sessions);
  return scan.sessions;
}

const opencode: AgentAdapter = {
  kind: "opencode",
  label: "OpenCode",
  home: ".local/share/opencode",
  matchesProcess: programNamed("opencode"),
  async list(root, listing) {
    if (!(await hasWork("opencode", root, listing))) return;
    const dbPath = `${trimSeparators(root.path)}/opencode.db`;
    const sessions = await scanSessionDb<OpenCodeSession>("opencode_sessions", dbPath, root.id, lastOpenCodeSessions);
    if (!sessions) return;
    await listByProcess("opencode", root, listing, async function* (since) {
      for (const session of sessions) {
        // Subagent sessions point at their parent; like Codex's internal rollouts they get no bird of their own
        if (session.parentId) continue;
        const id = `${root.id}/opencode/${session.id}`;
        if (!scanState.trackedIds.has(id) && (since === undefined || session.lastWriteAt < since)) continue;
        const file = new NativeFile(`${dbPath}#${session.id}`, session.id, 0, session.lastWriteAt);
        const tail = await readTailCachedWith(id, file, async () => {
          const messages = await invoke<OpenCodeMessage[] | null>("opencode_tail", { dbPath, sessionId: session.id });
          return parseOpenCodeMessages(messages ?? [], session);
        });
        yield { id, file, writtenAt: session.lastWriteAt, key: session.directory, read: async () => tail };
      }
    });
  },
};
const lastOpenCodeSessions = new Map<string, OpenCodeSession[]>();

const cursor: AgentAdapter = {
  kind: "cursor",
  label: "Cursor CLI",
  home: ".cursor/projects",
  // cursor-agent 2025.09.18 runs as `<home>/.local/share/cursor-agent/versions/<v>/node --use-system-ca <same>/index.js`.
  // 2026.10.18 keeps the name it was started by as argv[0] (`<home>/.local/bin/cursor-agent --use-system-ca
  // <same>/index.js`, or `agent ...` when started by that name), and spawns `<same>/node <same>/index.js
  // worker-server`, which outlives the session (its parent becomes pid 1) and is not a session
  matchesProcess: (argv) => {
    const script = argv.findIndex((arg) => /[\\/]cursor-agent[\\/]versions[\\/][^\\/]+[\\/]index\.js$/.test(arg));
    if (script >= 0) return argv[script + 1] !== "worker-server";
    return basenameOf(programOf(argv) ?? "") === "cursor-agent";
  },
  async list(root, listing) {
    await listByProcess(
      "cursor",
      root,
      listing,
      async function* (since) {
        for await (const project of root.handle.values()) {
          if (project.kind !== "directory") continue;
          let transcripts: NativeDirectoryHandle;
          try {
            transcripts = await project.getDirectoryHandle("agent-transcripts");
          } catch {
            continue;
          }
          for await (const dir of transcripts.values()) {
            if (dir.kind !== "directory") continue;
            let file: NativeFile;
            try {
              file = await (await dir.getFileHandle(`${dir.name}.jsonl`)).getFile();
            } catch {
              continue;
            }
            const id = `${root.id}/cursor/${project.name}/${dir.name}/${file.name}`;
            if (!scanState.trackedIds.has(id) && (since === undefined || file.lastModified < since)) {
              forgetCursorFile(file.path);
              continue;
            }
            yield {
              id,
              file,
              writtenAt: file.lastModified,
              key: project.name,
              // The transcript has no cwd; it is the matched process's
              read: async (cwd) => ({ ...(await readTailCachedWith(id, file, readCursorTail)), cwd }),
            };
          }
        }
      },
      cursorProjectSlug,
    );
  },
};

// Sakana Code indexes sessions in ~/.sakana/sessions.db; the JSONL transcripts themselves live in each workspace at
// <project>/.sakana/sessions/<id>.jsonl. The database is read-only here, and the transcript file being open is used
// to recognize sessions in the desktop app (which has no terminal process to match).
interface SakanaSession {
  id: string;
  project: string;
}

/**
 * The transcripts Sakana Code's processes hold open (program_open_files in Rust): its terminal processes and the
 * desktop app's. byName: the file names open in a `.sakana/sessions` folder; null where open files can't be listed per
 * process (Windows), so the candidates are asked one by one. Without a Sakana process nothing is held
 */
interface SakanaHeld {
  running: boolean;
  byName: Set<string> | null;
  reliable: boolean;
}

interface SakanaPrepared {
  sessionsByRoot: Map<string, SakanaSession[]>;
  held: SakanaHeld;
}

/** The desktop app's program (/Applications/Sakana Code.app/Contents/MacOS/sakanacode); it has no terminal */
const SAKANA_APP_PROGRAMS = ["sakanacode"];

async function sakanaHeld(listing: ScanListing): Promise<SakanaHeld> {
  const { processes } = await listing.processes("sakana");
  const scan = await invoke<{ running: boolean; files: string[] | null; reliable: boolean }>("program_open_files", {
    pids: processes.map((p) => p.pid),
    names: SAKANA_APP_PROGRAMS,
    suffix: ".jsonl",
  }).catch(() => ({ running: true, files: [] as string[], reliable: false }));
  const byName = scan.files
    ? new Set(scan.files.filter((f) => pathKey(parentDir(f)).endsWith("/.sakana/sessions")).map(basename))
    : null;
  return { running: scan.running, byName, reliable: scan.reliable };
}

const lastSakanaSessions = new Map<string, SakanaSession[]>();
const sakana: AgentAdapter = {
  kind: "sakana",
  label: "Sakana Code",
  home: ".sakana",
  matchesProcess: programNamed("sakana"),
  async prepare(roots, listing): Promise<SakanaPrepared> {
    const scans = await Promise.all(
      roots.map(async (root) => {
        const dbPath = `${trimSeparators(root.path)}/sessions.db`;
        const sessions = await scanSessionDb<SakanaSession>("sakana_sessions", dbPath, root.id, lastSakanaSessions);
        return [root.id, sessions ?? []] as const;
      }),
    );
    return { sessionsByRoot: new Map(scans), held: await sakanaHeld(listing) };
  },
  async list(root, listing, prepared) {
    const { sessionsByRoot, held: heldScan } = prepared as SakanaPrepared;
    const rows = sessionsByRoot.get(root.id) ?? [];
    const processScan = await listing.processes("sakana");
    const processKeys = new Set(processScan.processes.map((p) => pathKey(p.cwd)));
    // Only a transcript that is open, already a bird, or in the cwd of a Sakana process can be a bird, so only those
    // are read: the index keeps every session ever made. Where open files can't be listed per process (Windows),
    // which ones are open is only known by asking for each, so while Sakana runs every row is asked
    const askEach = heldScan.byName === null && heldScan.running;
    const candidates: { id: string; project: string; file: NativeFile }[] = [];
    for (const session of rows) {
      // The session id is a file name, not a path. Ignore malformed/stale index rows rather than allowing a path
      // separator in the database to escape the transcript directory.
      if (!/^[A-Za-z0-9_-]+$/.test(session.id) || !isAbsolutePath(session.project)) continue;
      const fileName = `${session.id}.jsonl`;
      const id = `${root.id}/sakana/${fileName}`;
      const open = heldScan.byName?.has(fileName) === true;
      if (!askEach && !open && !scanState.trackedIds.has(id) && !processKeys.has(pathKey(session.project))) continue;
      const path = `${trimSeparators(session.project)}/.sakana/sessions/${fileName}`;
      try {
        const file = await new NativeFileHandle(path, fileName).getFile();
        candidates.push({ id, project: session.project, file });
      } catch {
        // A database row can outlive a transcript the user deleted.
      }
    }

    const matches = matchSessionsToProcesses(
      candidates.map(({ id, project, file }) => ({ id, key: pathKey(project), writtenAt: file.lastModified })),
      processScan.processes.map((p) => ({ ...p, key: pathKey(p.cwd) })),
    );
    let held: (boolean | undefined)[] | null;
    if (!heldScan.reliable) held = null;
    else if (heldScan.byName) held = candidates.map(({ file }) => heldScan.byName?.has(file.name));
    else if (heldScan.running && candidates.length) held = await heldFilesByApp(candidates.map(({ file }) => file.path));
    else held = candidates.map(() => false);
    const heldReliable = Array.isArray(held) && held.length === candidates.length;

    for (let i = 0; i < candidates.length; i++) {
      const { id, project, file } = candidates[i];
      const match = matches.get(id);
      const isOpen = heldReliable && held?.[i] === true;
      const tracked = scanState.trackedIds.has(id);
      if (!isOpen && !match && !tracked) continue;
      const live = isOpen || match ? true : processScan.reliable && heldReliable ? false : undefined;
      const tail = await readTailCachedWith(id, file, (f) => readSakanaTail(f, project));
      listing.found.push(entryOf("sakana", root, id, file, tail, live, match?.pid));
    }
  },
};

// ---- ChatGPT dots: read from the ChatGPT desktop app's log (docs/design/chatgpt-dots.md) ----

interface AppProcessScan {
  processes: { pid: number; startedAt?: number }[];
  reliable: boolean;
}

// A first read of a long-running launch's log is spread over polls rather than sent over IPC in one piece
const DOT_READ_BYTES = 8 * 1024 * 1024;
const dotLaunches = new Map<string, DotLaunch & { startedAt: number }>(); // key: `<rootId>:<pid>`
const lastDotTails = new Map<string, { tail: TailInfo; pid: number }>(); // view id → last read, for a dot whose app quit
// Per root: one status file for all dots, read once a poll and handed to every running launch
const dotStatusReaders = new Map<string, DotStatusReader>();

/** The new lines of the dot's status file (none when it is missing or can't be read). Only read, never written */
async function readDotStatus(reader: DotStatusReader, now: number): Promise<DotLine[]> {
  try {
    const file = await new NativeFileHandle(DOT_STATUS_PATH, "status.jsonl").getFile();
    const range = reader.range(file.size);
    if (!range) return [];
    return reader.take(await file.slice(range.start, range.end).text(), range, now);
  } catch {
    return [];
  }
}

/** The log files a launch (pid) wrote, in the day folders from the day before it started through today */
async function dotLogFiles(root: NativeDirectoryHandle, pid: number, startedAt: number, now: number): Promise<NativeFile[]> {
  const files: NativeFile[] = [];
  for (const parts of dayFoldersSince(startedAt, now)) {
    let dir: NativeDirectoryHandle = root;
    try {
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
    } catch {
      continue;
    }
    for await (const child of dir.values()) {
      if (child.kind === "file" && pidOfLogFile(child.name) === pid) files.push(await child.getFile());
    }
  }
  return files;
}

/** Reads what was appended to the launch's log files and feeds it with the status lines; caughtUp: every file read to its end */
async function readDotLaunch(launch: DotLaunch, files: NativeFile[], now: number, status: DotLine[]): Promise<void> {
  // A file smaller than what was read of it was replaced: the launch is read again from the start
  if (files.some((f) => f.size < (launch.offsets.get(f.path) ?? 0))) launch.reset();
  const chunks: { path: string; text: string; start: number }[] = [];
  let caughtUp = true;
  for (const file of files) {
    const start = launch.offsets.get(file.path) ?? 0;
    if (file.size <= start) continue;
    const end = Math.min(file.size, start + DOT_READ_BYTES);
    if (end < file.size) caughtUp = false;
    chunks.push({ path: file.path, text: await file.slice(start, end).text(), start });
  }
  launch.feed(chunks, now, status, caughtUp);
}

const chatgptDots: AgentAdapter = {
  kind: "chatgpt-dot",
  label: "ChatGPT dots",
  home: "Library/Logs/com.openai.codex",
  // The app's main process by its bundle id (macOS only; app_processes returns none elsewhere, so nothing is read)
  async prepare(): Promise<AppProcessScan> {
    return invoke<AppProcessScan>("app_processes", { bundleId: CHATGPT_APP_BUNDLE_ID }).catch(() => ({
      processes: [],
      reliable: false,
    }));
  },
  async list(root, { now, found }, prepared) {
    const { processes, reliable } = prepared as AppProcessScan;
    const prefix = `${root.id}/chatgpt-dot/`;
    if (reliable) {
      for (const key of dotLaunches.keys()) {
        if (key.startsWith(`${root.id}:`) && !processes.some((p) => key === `${root.id}:${p.pid}`)) dotLaunches.delete(key);
      }
    }
    // A room is shown from the newest launch that has it
    const shown = new Map<string, { tail: TailInfo; pid: number; startedAt: number }>();
    let reader = dotStatusReaders.get(root.id);
    if (!reader) dotStatusReaders.set(root.id, (reader = new DotStatusReader()));
    const status = processes.length > 0 ? await readDotStatus(reader, now) : [];
    for (const { pid, startedAt = 0 } of processes) {
      const key = `${root.id}:${pid}`;
      let launch = dotLaunches.get(key);
      if (!launch) dotLaunches.set(key, (launch = Object.assign(new DotLaunch(), { startedAt })));
      await readDotLaunch(launch, await dotLogFiles(root.handle, pid, startedAt || now, now), now, status);
      for (const [roomId, room] of launch.rooms) {
        const id = `${prefix}${roomId}`;
        const prev = shown.get(id);
        if (!prev || prev.startedAt <= startedAt) shown.set(id, { tail: dotTail(room), pid, startedAt });
      }
    }
    const entry = (id: string, tail: TailInfo, live: boolean | undefined, pid: number | undefined): LiveFoundEntry => ({
      agent: "chatgpt-dot",
      rootId: root.id,
      rootLabel: root.label,
      // One icon set row for all dots
      slug: "chatgpt-dot",
      file: new NativeFile(`${root.path}#${id.slice(prefix.length)}`, id.slice(prefix.length), 0, tail.lastEventAt ?? now),
      id,
      tail,
      chicks: [],
      live,
      pid,
    });
    for (const [id, { tail, pid }] of shown) {
      lastDotTails.set(id, { tail, pid });
      found.push(entry(id, tail, true, pid));
    }
    // A dot shown before whose launch is gone (the app quit): it leaves as an ended session's bird does
    for (const [id, last] of lastDotTails) {
      if (!id.startsWith(prefix) || shown.has(id)) continue;
      if (!scanState.trackedIds.has(id)) {
        lastDotTails.delete(id);
        continue;
      }
      found.push(entry(id, last.tail, reliable ? false : undefined, reliable ? undefined : last.pid));
    }
  },
};

export const AGENTS: AgentAdapter[] = [claude, codex, qwen, copilot, gemini, opencode, cursor, sakana, chatgptDots];

/** The agents whose folders this app watches. Only Claude Code and Codex send reports, so Hatobumi needs no others */
export const WATCHED_AGENTS: AgentAdapter[] = THIS_APP === "hatobumi" ? [claude, codex] : AGENTS;

export function agentOf(kind: AgentKind): AgentAdapter {
  return AGENTS.find((a) => a.kind === kind) ?? claude;
}
