// The ChatGPT dots adapter over an in-memory log folder (docs/design/chatgpt-dots.md): only the running app's own files are
// read, the bird's pid (the jump target) is the app's main process, never a helper's, and a dot whose app quit is pushed
// as ended. The dot's own status file reaches the bird, and through the whole scan (scanSessions → buildViews) a done
// with the dot's note gives a view whose summary is that note, so requestJudgements asks nothing for it. One file with one
// mock of the Tauri core: two test files mocking it apart reach each other's adapter state. Room ids, file names and
// notes are made up in the shape of the real ones
import { describe, expect, mock, setSystemTime, test } from "bun:test";
import { coreWith } from "./helpers/tauri-core-mock.ts";
import { DOT_STATUS_PATH } from "../src/lib/chatgpt-dots.ts";

const T0 = Date.parse("2026-12-17T05:00:00.000Z");
const ROOM_APP = "0123456789abcdef0123456789abcdef";
const ROOM_HELPER = "fedcba9876543210fedcba9876543210";
const APP_PID = 4688;
const HELPER_PID = 5217;

const line = (s: number, stage: string, outcome: string, room: string, from = T0) =>
  `${new Date(from + s * 1000).toISOString()} info [electron-message-handler] Orbit messaging stage event=orbit.messaging.stage ` +
  `messageId=m${s} outcome=${outcome} roomId=${room} roomKind=dot stage=${stage} surface=orbit`;

const ROOT = "/logs";
const day = new Date(T0);
const dayPath = (d: Date) => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
const DAY_DIR = `${ROOT}/${dayPath(day)}`;
const files = new Map<string, string>([
  [
    `${DAY_DIR}/codex-desktop-00000000-0000-4000-8000-000000000000-${APP_PID}-t0-i1-041613-0.log`,
    [line(0, "client.send", "started", ROOM_APP), line(4, "client.pubsub_received", "unmatched", ROOM_APP)].join("\n") + "\n",
  ],
  // Not written by the app's main process: never read, even with dot lines in it
  [
    `${DAY_DIR}/codex-desktop-00000000-0000-4000-8000-000000000000-${HELPER_PID}-t0-i1-041616-0.log`,
    line(1, "client.send", "started", ROOM_HELPER) + "\n",
  ],
]);
// A second watched folder for the scan, filled by its test
const ROOT_SCAN = "/logs-scan";
const ROOM_SCAN = "00112233445566778899aabbccddeeff";
const dirs = () => {
  const out = new Set<string>();
  for (const path of files.keys()) {
    const root = [ROOT, ROOT_SCAN].find((r) => path.startsWith(`${r}/`));
    if (!root) continue;
    for (let d = path.slice(0, path.lastIndexOf("/")); d.length >= root.length; d = d.slice(0, d.lastIndexOf("/"))) out.add(d);
  }
  return out;
};

let processes: { pid: number; startedAt?: number }[] = [{ pid: APP_PID, startedAt: T0 - 3600_000 }];
const asked: unknown[] = [];
const statted: string[] = [];
// The dot's status file as the adapter asks Rust for it (Rust expands ~); in memory here, the real one is never touched
const STATUS_PATH = DOT_STATUS_PATH;
mock.module("@tauri-apps/api/core", () => coreWith({
  isTauri: () => false,
  invoke: async (command: string, args: Record<string, unknown>) => {
    if (command === "app_processes") {
      asked.push(args.bundleId);
      return { processes, reliable: true };
    }
    if (command === "fs_stat") {
      const path = args.path as string;
      statted.push(path);
      if (dirs().has(path)) return { name: path, kind: "directory", size: 0, mtimeMs: 0 };
      const text = files.get(path);
      if (text === undefined) throw `NotFound: ${path}`;
      return { name: path, kind: "file", size: new TextEncoder().encode(text).length, mtimeMs: 0 };
    }
    if (command === "fs_list") {
      const dir = args.path as string;
      return [...files.entries()]
        .filter(([p]) => p.slice(0, p.lastIndexOf("/")) === dir)
        .map(([p, text]) => ({ name: p.slice(dir.length + 1), kind: "file", size: new TextEncoder().encode(text).length, mtimeMs: 0 }));
    }
    if (command === "fs_read") {
      const bytes = new TextEncoder().encode(files.get(args.path as string) ?? "");
      return new TextDecoder().decode(bytes.slice(args.start as number, args.end as number));
    }
    throw new Error(`unexpected ${command}`);
  },
}));

const { agentOf } = await import("../src/lib/agents.ts");
const { NativeDirectoryHandle } = await import("../src/lib/native-fs.ts");
const { scanState } = await import("../src/lib/session-store.ts");
const { focusTargetOf } = await import("../src/lib/terminal-focus.ts");
import type { LiveFoundEntry } from "../src/lib/session-types.ts";
import type { RootEntry } from "../src/lib/settings-store.ts";

const root: RootEntry = { id: "r", kind: "chatgpt-dot", label: "ChatGPT dots", path: ROOT, builtin: true, handle: new NativeDirectoryHandle(ROOT) };

async function list(): Promise<LiveFoundEntry[]> {
  const adapter = agentOf("chatgpt-dot");
  const listing = { now: T0 + 30_000, found: [] as LiveFoundEntry[] } as unknown as Parameters<typeof adapter.list>[1];
  const prepared = await adapter.prepare?.([root], listing);
  await adapter.list(root, listing, prepared);
  return listing.found;
}

describe("the ChatGPT dots adapter", () => {
  test("reads only the app's own log, and the bird's pid is the app's main process", async () => {
    const found = await list();
    expect(asked).toContain("com.openai.codex");
    expect(found.map((f) => [f.id, f.pid, f.live, f.tail.kind])).toEqual([[`r/chatgpt-dot/${ROOM_APP}`, APP_PID, true, "tool_result"]]);
    expect(found[0].slug).toBe("chatgpt-dot");
    // The status file was looked for and is missing: nothing changed
    expect(statted).toContain(STATUS_PATH);
  });

  // The lines are older than this run's start, so they give the state only (no events to look into)
  test("the dot's status file reaches the room: its done ends the turn", async () => {
    files.set(STATUS_PATH, `${JSON.stringify({ at: "2026-12-17T14:00:10+09:00", state: "done", text: "Report sent" })}\n`);
    const found = await list();
    files.delete(STATUS_PATH);
    expect([found[0].tail.kind, found[0].tail.turnEnded, found[0].tail.lastEventAt]).toEqual(["assistant_text", true, T0 + 10_000]);
  });

  test("a click brings forward the app's main process by its bundle id, never a helper's pid", () => {
    const id = `r/chatgpt-dot/${ROOM_APP}`;
    scanState.jumpPids.set(id, APP_PID);
    expect(focusTargetOf(id, [root])).toEqual({ kind: "app", pid: APP_PID, bundleId: "com.openai.codex" });
    scanState.jumpPids.delete(id);
    expect(focusTargetOf(id, [root])).toBeNull();
  });

  test("when the app quits, a dot already shown is pushed as ended; one not shown is dropped", async () => {
    scanState.trackedIds.add(`r/chatgpt-dot/${ROOM_APP}`);
    processes = [];
    const found = await list();
    expect(found.map((f) => [f.id, f.live])).toEqual([[`r/chatgpt-dot/${ROOM_APP}`, false]]);
    scanState.trackedIds.clear();
    expect(await list()).toEqual([]);
  });
});

describe("a dot's done with its own note, through the whole scan", () => {
  test("the view is done, its reply and summary are the note, and the done event reads it as it is", async () => {
    // Lines after this run's start (DOTS_READ_FROM, whenever the module was first loaded in this test process) make events
    const { DOTS_READ_FROM } = await import("../src/lib/chatgpt-dots.ts");
    const base = Math.ceil((DOTS_READ_FROM + 1000) / 1000) * 1000;
    const at = (s: number) => new Date(base + s * 1000).toISOString().replace(/\.000Z$/, "Z");
    processes = [{ pid: APP_PID, startedAt: base - 3600_000 }];
    const logPath = `${ROOT_SCAN}/${dayPath(new Date(base))}/codex-desktop-00000000-0000-4000-8000-000000000000-${APP_PID}-t0-i1-041613-0.log`;
    files.set(
      logPath,
      [
        line(1, "client.send", "started", ROOM_SCAN, base),
        line(17, "client.pubsub_received", "unmatched", ROOM_SCAN, base),
        line(41, "client.pubsub_received", "unmatched", ROOM_SCAN, base),
      ].join("\n") + "\n",
    );
    files.set(
      STATUS_PATH,
      [
        JSON.stringify({ at: at(16), state: "working", text: "Checking the build" }),
        JSON.stringify({ at: at(40), state: "done", text: "Build fixed" }),
      ].join("\n") + "\n",
    );
    const { scanSessions } = await import("../src/lib/sessions.ts");
    const scanRoot: RootEntry = { id: "s", kind: "chatgpt-dot", label: "ChatGPT dots", path: ROOT_SCAN, builtin: true, handle: new NativeDirectoryHandle(ROOT_SCAN) };
    setSystemTime(new Date(base + 50_000));
    try {
      const { views, events } = await scanSessions([scanRoot]);
      expect(views.map((v) => [v.id, v.state, v.reply?.text, v.summary])).toEqual([
        [`s/chatgpt-dot/${ROOM_SCAN}`, "done", "Build fixed", "Build fixed"],
      ]);
      // requestJudgements (src/perch/use-turn-judgements.ts) asks only for a view with a reply and no summary
      expect(views.filter((v) => v.reply && !v.summary && !v.ask)).toEqual([]);
      const done = events.filter((e) => e.sessionId === `s/chatgpt-dot/${ROOM_SCAN}` && e.type === "done");
      expect(done.map((e) => [e.assistantText, e.replyAsIs])).toEqual([["Build fixed", true]]);
    } finally {
      setSystemTime();
      files.delete(STATUS_PATH);
      files.delete(logPath);
    }
  });
});
