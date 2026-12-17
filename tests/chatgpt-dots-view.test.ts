// A ChatGPT dot's done with its own note, through the whole scan (scanSessions → buildViews in lib/sessions.ts): the view
// carries the note as its summary, which is what keeps requestJudgements (src/perch/use-turn-judgements.ts) from asking
// for a summary or a turn verdict (docs/design/chatgpt-dots.md "Status file: detailed design"). The log folder and the
// status file are in memory; room ids, message ids and the note are made up
import { describe, expect, mock, setSystemTime, test } from "bun:test";

const T0 = Date.parse("2026-12-17T05:00:00.000Z");
// The dots adapter takes the time it was loaded as the start of this run: lines after it make events
setSystemTime(new Date(T0));

const ROOM = "0123456789abcdef0123456789abcdef";
const APP_PID = 4688;
const ROOT = "/logs";
const STATUS_PATH = "~/.tomarigi/dots/status.jsonl";
const line = (s: number, stage: string, outcome: string) =>
  `${new Date(T0 + s * 1000).toISOString()} info [electron-message-handler] Orbit messaging stage event=orbit.messaging.stage ` +
  `messageId=m${s} outcome=${outcome} roomId=${ROOM} roomKind=dot stage=${stage} surface=orbit`;
const status = (s: number, state: string, text?: string) =>
  JSON.stringify({ at: new Date(T0 + s * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"), state, ...(text !== undefined && { text }) });

const day = new Date(T0);
const DAY_DIR = `${ROOT}/${day.getFullYear()}/${String(day.getMonth() + 1).padStart(2, "0")}/${String(day.getDate()).padStart(2, "0")}`;
const files = new Map<string, string>([
  [
    `${DAY_DIR}/codex-desktop-00000000-0000-4000-8000-000000000000-${APP_PID}-t0-i1-041613-0.log`,
    [line(1, "client.send", "started"), line(17, "client.pubsub_received", "unmatched"), line(41, "client.pubsub_received", "unmatched")].join("\n") +
      "\n",
  ],
  [STATUS_PATH, [status(16, "working", "Checking the build"), status(40, "done", "Build fixed")].join("\n") + "\n"],
]);
const dirs = () => {
  const out = new Set<string>();
  for (const p of files.keys()) {
    if (!p.startsWith(ROOT)) continue;
    for (let d = p.slice(0, p.lastIndexOf("/")); d.length >= ROOT.length; d = d.slice(0, d.lastIndexOf("/"))) out.add(d);
  }
  return out;
};
const size = (text: string) => new TextEncoder().encode(text).length;

mock.module("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: async (command: string, args: Record<string, unknown>) => {
    const path = args.path as string;
    switch (command) {
      case "app_processes":
        return { processes: [{ pid: APP_PID, startedAt: T0 - 3600_000 }], reliable: true };
      case "fs_stat": {
        if (dirs().has(path)) return { name: path, kind: "directory", size: 0, mtimeMs: 0 };
        const text = files.get(path);
        if (text === undefined) throw `NotFound: ${path}`;
        return { name: path, kind: "file", size: size(text), mtimeMs: 0 };
      }
      case "fs_list":
        return [...files.entries()]
          .filter(([p]) => p.slice(0, p.lastIndexOf("/")) === path)
          .map(([p, text]) => ({ name: p.slice(path.length + 1), kind: "file", size: size(text), mtimeMs: 0 }));
      case "fs_read": {
        const bytes = new TextEncoder().encode(files.get(path) ?? "");
        return new TextDecoder().decode(bytes.slice(args.start as number, args.end as number));
      }
      default:
        // Other agents' liveness and the watch links: nothing running, nothing linked
        throw `NotFound: ${command}`;
    }
  },
}));

const { scanSessions } = await import("../src/lib/sessions.ts");
const { NativeDirectoryHandle } = await import("../src/lib/native-fs.ts");
import type { RootEntry } from "../src/lib/settings-store.ts";

const root: RootEntry = { id: "r", kind: "chatgpt-dot", label: "ChatGPT dots", path: ROOT, builtin: true, handle: new NativeDirectoryHandle(ROOT) };

describe("a dot's done with its own note, through the scan", () => {
  test("the view is done, its reply and summary are the note, and the done event reads it as it is", async () => {
    setSystemTime(new Date(T0 + 50_000));
    const { views, events } = await scanSessions([root]);
    setSystemTime();
    expect(views.map((v) => [v.id, v.state, v.reply?.text, v.summary])).toEqual([
      [`r/chatgpt-dot/${ROOM}`, "done", "Build fixed", "Build fixed"],
    ]);
    // requestJudgements asks only for a view with a reply and no summary
    const asked = views.filter((v) => v.reply && !v.summary && !v.ask);
    expect(asked).toEqual([]);
    const done = events.filter((e) => e.type === "done");
    expect(done.map((e) => [e.assistantText, e.replyAsIs])).toEqual([["Build fixed", true]]);
  });
});
