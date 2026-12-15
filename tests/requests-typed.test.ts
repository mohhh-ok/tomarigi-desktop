// What counts as a message the user typed, the source of the Requests tab's rows (docs/design/requests.md "What a typed
// message is"): Claude Code's lines by origin, and each other agent's user events through its own reader. Made-up text
import { describe, expect, test } from "bun:test";
import { readTail } from "../src/lib/transcript.ts";
import { mergeTyped, typedFromEvents, typedMessageOf } from "../src/lib/typed-messages.ts";
import type { TranscriptEntry } from "../src/lib/transcript-entry.ts";
import { parseJsonl } from "../src/lib/agent-tail.ts";
import { parseQwenLines } from "../src/lib/qwen-transcript.ts";
import { parseCopilotLines } from "../src/lib/copilot-transcript.ts";
import { parseGeminiLines } from "../src/lib/gemini-transcript.ts";
import { parseOpenCodeMessages, type OpenCodeMessage } from "../src/lib/opencode-transcript.ts";
import { lineTimesOf, parseCursorLines } from "../src/lib/cursor-transcript.ts";
import { readCodexTail } from "../src/lib/codex-transcript.ts";
import { parseSakanaLines } from "../src/lib/sakana-transcript.ts";
import { fileOf } from "./helpers/native-file.ts";

const T0 = Date.parse("2026-11-20T01:00:00.000Z");
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const jsonl = (...lines: object[]) => parseJsonl(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
const typedText = (entry: object) => typedMessageOf(entry as TranscriptEntry, T0)?.text;

describe("Claude Code", () => {
  const user = (content: unknown, extra: object = {}) => ({ type: "user", message: { role: "user", content }, ...extra });
  const cases: [string, object, string | undefined][] = [
    ["typed (turnOrigin human)", user("Fix the login", { turnOrigin: "human", origin: { kind: "human" } }), "Fix the login"],
    ["typed (origin human only)", user("Fix the login", { origin: { kind: "human" } }), "Fix the login"],
    ["older version without origin", user("Fix the login"), "Fix the login"],
    ["text blocks with an image", user([{ type: "image" }, { type: "text", text: "Match this" }], { turnOrigin: "human" }), "Match this"],
    ["another session's message", user("Please build it", { isMeta: true, turnOrigin: "peer", origin: { kind: "peer" } }), undefined],
    ["a task notification", user("<task-notification>done</task-notification>", { turnOrigin: "task_notification", origin: { kind: "task-notification" } }), undefined],
    ["the desktop app's first prompt of a started session", user("Build the page", { turnOrigin: "sdk" }), undefined],
    ["the desktop app's own turn", user("Build the page", { turnOrigin: "host_synthetic" }), undefined],
    ["a compaction summary", user("This session is being continued from a previous conversation", { isCompactSummary: true }), undefined],
    ["a built-in command's echo", user("<command-name>/compact</command-name>\n<command-message>compact</command-message>"), undefined],
    [
      "a typed skill",
      user("<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>--dry</command-args>", { turnOrigin: "human", origin: { kind: "human" } }),
      "/review --dry",
    ],
    ["the older form of another session's message", user('Another Claude session sent a message:\n<x teammate_id="a">hi</x>'), undefined],
    ["an interruption", user("[Request interrupted by user]"), undefined],
    ["a tool result", user([{ type: "tool_result", content: "ok" }], { origin: { kind: "human" } }), undefined],
    ["a subagent's line", user("Search", { isSidechain: true }), undefined],
    ["a non-human origin.kind without turnOrigin", user("<task-notification>done</task-notification>", { origin: { kind: "task-notification" } }), undefined],
    ["an empty text block beside the text", user([{ type: "text", text: "" }, { type: "text", text: "Fix the login" }], { turnOrigin: "human" }), "Fix the login"],
    [
      "a typed skill whose arguments close past 500 characters keeps them (cut after)",
      user(`<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>${"a".repeat(600)}</command-args>`, { turnOrigin: "human" }),
      `/review ${"a".repeat(600)}`.slice(0, 500),
    ],
    [
      "a queued prompt as text blocks",
      { type: "attachment", attachment: { type: "queued_command", origin: { kind: "human" }, prompt: [{ type: "text", text: "and the footer too" }] } },
      "and the footer too",
    ],
    [
      "a prompt typed while the agent works",
      { type: "attachment", attachment: { type: "queued_command", origin: { kind: "human" }, prompt: "and the footer too" } },
      "and the footer too",
    ],
    [
      "another session's message while the agent works",
      { type: "attachment", isMeta: true, attachment: { type: "queued_command", origin: { kind: "peer" }, prompt: "report" } },
      undefined,
    ],
  ];
  for (const [name, entry, expected] of cases) {
    test(name, () => expect(typedText(entry)).toBe(expected));
  }

  test("readTail gives the typed messages of the window, skipping a fork's copied lines", async () => {
    const lines = [
      { ...user("copied request", { turnOrigin: "human" }), sessionId: "parent", timestamp: iso(0) },
      { ...user("own request", { turnOrigin: "human" }), sessionId: "own", timestamp: iso(1) },
      { type: "assistant", sessionId: "own", timestamp: iso(2), message: { role: "assistant", content: [{ type: "text", text: "Done." }] } },
      { ...user("from a peer", { isMeta: true, turnOrigin: "peer" }), sessionId: "own", timestamp: iso(3) },
    ];
    const tail = await readTail(fileOf(lines), { ownSessionId: "own", typed: true });
    expect(tail.typed).toEqual([{ at: T0 + 1000, text: "own request" }]);
    // A released build reads without typed (lib/session-tail.ts passes REQUESTS_ENABLED): nothing is collected
    expect((await readTail(fileOf(lines), { ownSessionId: "own" })).typed).toBeUndefined();
  });
});

test("a prompt written twice (queued, then as a line) is one message", () => {
  const merged = mergeTyped([{ at: 1_000, text: "and the footer" }], [{ at: 20_000, text: "and the footer" }, { at: 30_000, text: "next" }]);
  expect(merged.map((m) => m.text)).toEqual(["and the footer", "next"]);
});

describe("other agents, through their own readers", () => {
  test("Qwen Code: a user record, not a machine subtype", () => {
    const base = { sessionId: "s", cwd: "/Users/me/app" };
    const typed = { ...base, timestamp: iso(0), type: "user", message: { role: "user", parts: [{ text: "List the files" }] } };
    const cron = { ...base, timestamp: iso(1), type: "user", subtype: "cron", message: { role: "user", parts: [{ text: "scheduled run" }] } };
    expect(typedFromEvents(parseQwenLines(jsonl(typed, cron)).events).map((m) => m.text)).toEqual(["List the files"]);
  });

  test("GitHub Copilot CLI: user.message of the main agent", () => {
    const ev = (type: string, s: number, data: object, extra: object = {}) => ({ type, data, id: `e${s}`, timestamp: iso(s), parentId: null, ...extra });
    const tail = parseCopilotLines(jsonl(ev("user.message", 1, { content: "Fix the test" }), ev("user.message", 2, { content: "sub prompt" }, { agentId: "sub" })));
    expect(typedFromEvents(tail.events).map((m) => m.text)).toEqual(["Fix the test"]);
  });

  test("Gemini CLI: user messages with text; a tool's result has none", () => {
    const user = { id: "m1", timestamp: iso(1), type: "user", content: [{ text: "List the files" }] };
    const result = { id: "m2", timestamp: iso(2), type: "user", content: [{ functionResponse: { id: "c1" } }] };
    expect(typedFromEvents(parseGeminiLines(jsonl(user, result)).events).map((m) => m.text)).toEqual(["List the files"]);
  });

  test("OpenCode: a user message's text parts that are not synthetic", () => {
    const session = { id: "ses_a", directory: "/Users/me/app", parentId: null, timeCreated: T0, lastWriteAt: T0 };
    const message = (id: string, parts: OpenCodeMessage["parts"]): OpenCodeMessage => ({
      id,
      timeCreated: T0,
      timeUpdated: T0,
      data: { role: "user", time: { created: T0 } },
      parts,
    });
    const typed = message("m1", [{ type: "text", text: { head: "Rename the file", tail: "Rename the file" } }]);
    const synthetic = message("m2", [{ type: "text", synthetic: true, text: { head: "Called the tool", tail: "Called the tool" } }]);
    expect(typedFromEvents(parseOpenCodeMessages([typed, synthetic], session).events).map((m) => m.text)).toEqual(["Rename the file"]);
  });

  test("Cursor CLI: the part inside <user_query>", () => {
    const prompt = { role: "user", message: { content: [{ type: "text", text: "<timestamp>Tuesday</timestamp>\n<user_query>\nFix the build\n</user_query>" }] } };
    const lines = jsonl(prompt);
    const tail = parseCursorLines(lines, lineTimesOf("/tmp/requests-cursor.jsonl", lines.at(-1)!.end, T0), "/Users/me/app");
    expect(typedFromEvents(tail.events).map((m) => m.text.trim())).toEqual(["Fix the build"]);
  });

  test("Sakana Code: a user message, not a subagent's (author) or a local slash command (is_cmd)", () => {
    const user = (s: number, content: string, extra: object = {}) => ({ type: "message", ts: T0 + s * 1000, role: "user", content, ...extra });
    const lines = jsonl(user(1, "Add a test"), user(2, "Review the diff", { author: "reviewer" }), user(3, "/model", { is_cmd: true }));
    expect(typedFromEvents(parseSakanaLines(lines, "/Users/me/app").events).map((m) => m.text)).toEqual(["Add a test"]);
  });

  test("Codex: a user message, not the context Codex writes", async () => {
    const msg = (s: number, text: string) => ({
      timestamp: iso(s),
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text }] },
    });
    const tail = await readCodexTail(fileOf([msg(0, "<environment_context>cwd</environment_context>"), msg(1, "<user_instructions>rules</user_instructions>"), msg(2, "Add a test")]));
    expect(typedFromEvents(tail.events).map((m) => m.text)).toEqual(["Add a test"]);
  });
});
