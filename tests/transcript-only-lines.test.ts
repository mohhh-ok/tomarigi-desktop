// A line Claude Code writes to the transcript only after a turn ended (queueTranscriptOnly: a background agent's
// task-notification whose report the session already took) doesn't start a turn, so it doesn't make the session working
// (docs/design/bird-states.md "Bird states"). The reported case: app-x wrote its reply asking the user to decide, ended its
// turn, and 9 ms later the notification of its verifier agent was written with no turn after it; the app showed app-x
// working for minutes and the concierge, seeing no session that needs a reply or is done, said nothing
import { describe, expect, test } from "bun:test";
import { deriveState } from "../src/lib/bird-state.ts";
import { conciergeStateOf, conciergeTriggerClasses } from "../src/lib/concierge.ts";
import type { NativeFile } from "../src/lib/native-fs.ts";
import type { SessionView } from "../src/lib/session-types.ts";
import { readEventsInRange, readTail } from "../src/lib/transcript.ts";
import { startsTurn } from "../src/lib/transcript-peers.ts";
import { waitsOnDeveloper, withTurnVerdict } from "../src/lib/turn-verdict.ts";

function fileOf(lines: object[]): NativeFile {
  const text = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  const bytes = new TextEncoder().encode(text);
  return {
    path: "/tmp/t.jsonl",
    name: "t.jsonl",
    size: bytes.length,
    lastModified: 0,
    slice: (start = 0, end = bytes.length) => ({
      text: async () => new TextDecoder().decode(bytes.slice(start < 0 ? bytes.length + start : start, end)),
    }),
  } as unknown as NativeFile;
}

const BASE = Date.parse("2026-01-01T00:00:00.000Z");
const at = (ms: number) => new Date(BASE + ms).toISOString();

// The lines as the transcript had them, in file order (ms from the reply)
const handBack = {
  type: "user",
  isMeta: true,
  timestamp: at(-8_600),
  origin: { kind: "peer", name: "verifier" },
  message: { content: "Another Claude session sent a message: [Subagent hand-back] …" },
};
const enqueue = {
  type: "queue-operation",
  operation: "enqueue",
  timestamp: at(-8_370),
  content: "<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>",
};
const reply = {
  type: "assistant",
  timestamp: at(0),
  message: { content: [{ type: "text", text: "返信の文は下のとおりです。送るかを決めてください。" }] },
};
const dequeue = { type: "queue-operation", operation: "dequeue", timestamp: at(6) };
const hook = { type: "system", subtype: "stop_hook_summary", timestamp: at(2) };
const end = { type: "system", subtype: "turn_duration", timestamp: at(3) };
const notification = {
  type: "user",
  timestamp: at(12),
  origin: { kind: "task-notification", producer: "session-task" },
  promptSource: "system",
  queueTranscriptOnly: true,
  queueSkipAttachments: true,
  message: {
    role: "user",
    content:
      '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent "Verify reply" finished</summary>\n</task-notification>',
  },
};
// A meta line written to the transcript only (no origin), as Claude Code writes them after a hand-back
const metaOnly = {
  type: "user",
  isMeta: true,
  timestamp: at(13),
  queueTranscriptOnly: true,
  message: { content: "<system-reminder>\n<tools-used-before-summary>SubagentHandback</tools-used-before-summary>\n</system-reminder>" },
};
const away = { type: "system", subtype: "away_summary", timestamp: at(182_000), content: "次は、送るかを決めていただくことです。" };

const lines = [handBack, enqueue, reply, dequeue, hook, end, notification, metaOnly, away];

/** app-x as the app builds it at sinceMs after its last write, with the turn verdict its reply got */
async function appX(sinceMs: number, ask: "asking" | "not_asking"): Promise<SessionView> {
  const tail = await readTail(fileOf(lines));
  const base: SessionView = {
    id: "app-x",
    project: "app-x",
    slug: "app-x",
    state: deriveState(tail, sinceMs, false),
    sinceMs,
    reply: { at: BASE, text: "返信の文は下のとおりです。送るかを決めてください。" },
  };
  return withTurnVerdict(base, { ask: { status: ask }, line: "返信の文を出した", continuing: false });
}

describe("a notification written to the transcript only after the turn ended", () => {
  test("leaves the turn ended, the reply the last state line, and the last write at the turn's end", async () => {
    const tail = await readTail(fileOf(lines));
    expect(tail.kind).toBe("assistant_text");
    expect(tail.turnEnded).toBe(true);
    // The notification and the meta line are no write: the last one is the dequeue just before turn_duration
    expect(tail.lastEventAt).toBe(BASE + 6);
    expect(tail.events.at(-1)?.kind).toBe("assistant_text");
    expect(tail.events.some((e) => e.at === BASE + 12)).toBe(false);
  });

  test("gives no event when read as bytes outside the tail window either", async () => {
    const file = fileOf(lines);
    const events = await readEventsInRange(file, 0, file.size);
    expect(events.at(-1)?.kind).toBe("assistant_text");
    expect(events.some((e) => e.at === BASE + 12 || e.at === BASE + 13)).toBe(false);
  });

  test("still gives the agent's completion signal", async () => {
    const tail = await readTail(fileOf(lines));
    expect(tail.chickSignals.has("a1")).toBe(true);
  });

  test("starts no turn", () => {
    expect(startsTurn(notification)).toBe(false);
    expect(startsTurn(metaOnly)).toBe(false);
    expect(startsTurn({ ...notification, queueTranscriptOnly: undefined })).toBe(true);
  });

  test("keeps the session done, not working, minutes later", async () => {
    for (const sinceMs of [7_000, 60_000, 283_000]) {
      expect((await appX(sinceMs, "not_asking")).state).toBe("done");
    }
  });

  test("the concierge sees it as needing a reply when its reply asks, else as done", async () => {
    const asking = await appX(283_000, "asking");
    expect(waitsOnDeveloper(asking)).toBe(true);
    expect(conciergeStateOf(asking)).toBe("reply");
    expect(conciergeTriggerClasses([asking]).get("app-x")).toBe("reply");
    const finished = await appX(60_000, "not_asking");
    expect(conciergeStateOf(finished)).toBe("stopped");
    expect(conciergeTriggerClasses([finished]).get("app-x")).toBe("done");
  });

  test("the same notification as a real prompt (no queueTranscriptOnly) still starts working", async () => {
    const prompt = { ...notification, queueTranscriptOnly: undefined };
    const tail = await readTail(fileOf([reply, hook, end, prompt]));
    expect(tail.kind).toBe("user");
    expect(deriveState(tail, 60_000, false)).toBe("working");
  });
});
