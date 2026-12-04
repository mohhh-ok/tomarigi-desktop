// A session another session started never lists its first prompt, the brief it was given, as a request
// (docs/design/requests.md "What is read", "What a typed message is", "Kept"). Made-up text and names
import { describe, expect, test } from "bun:test";
import { readTail } from "../src/lib/transcript.ts";
import { childBriefAt, withoutChildBrief } from "../src/lib/typed-messages.ts";
import {
  addTypedRows,
  applyAnswer,
  applySentAnswer,
  dropChildBriefRows,
  EMPTY_KEPT,
  keptTranscripts,
  sentAsk,
  turnAsk,
  type RequestRow,
} from "../src/lib/requests.ts";
import type { FirstPrompt } from "../src/lib/watching.ts";
import { fileOf } from "./helpers/native-file.ts";

const T0 = Date.parse("2026-11-20T01:00:00.000Z");
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const prompt = (ms: number, text: string, turnOrigin: string) => ({
  type: "user",
  timestamp: iso(ms),
  turnOrigin,
  ...(turnOrigin === "human" && { origin: { kind: "human" } }),
  message: { role: "user", content: text },
});
const reply = (ms: number, text: string) => ({ type: "assistant", timestamp: iso(ms), message: { role: "assistant", content: [{ type: "text", text }] } });
const first = (over: Partial<FirstPrompt>): FirstPrompt => ({ turnOrigin: "human", namedAtLaunch: false, sessionStartAt: iso(-5_000), at: iso(0), ...over });

/** The typed messages a session's transcript gives, as the app reads them, minus a child's first prompt */
async function typedOf(lines: object[], firstPrompt: FirstPrompt): Promise<string[]> {
  const tail = await readTail(fileOf(lines), { ownSessionId: "own", typed: true });
  return withoutChildBrief(tail.typed ?? [], firstPrompt).map((m) => m.text);
}

describe("a child's first prompt is not a typed message", () => {
  const lines = [prompt(0, "# Task: app-x", "human"), reply(60_000, "Done"), prompt(120_000, "Also add a test", "human"), reply(180_000, "Added")];

  test("a terminal child given a name and a prompt at launch", async () => {
    const child = first({ namedAtLaunch: true, sessionStartAt: iso(-100) });
    expect(await typedOf(lines, child)).toEqual(["Also add a test"]);
    expect(childBriefAt(child)).toBe(T0);
  });

  test("a first prompt with turnOrigin sdk (the desktop app's start_session)", async () => {
    const sdkLines = [prompt(0, "Build the page", "sdk"), reply(60_000, "Done"), prompt(120_000, "Make it blue", "human")];
    const child = first({ turnOrigin: "sdk", sessionStartAt: null });
    expect(await typedOf(sdkLines, child)).toEqual(["Make it blue"]);
    expect(childBriefAt(child)).toBe(T0);
  });

  test("a session the user started keeps its first prompt", async () => {
    // A name given at launch but a prompt typed seconds later, and a prompt at launch without a name: both the user's
    for (const own of [first({ namedAtLaunch: true, sessionStartAt: iso(-10_000) }), first({ namedAtLaunch: false, sessionStartAt: iso(-100) })]) {
      expect(await typedOf(lines, own)).toEqual(["# Task: app-x", "Also add a test"]);
      expect(childBriefAt(own)).toBeUndefined();
    }
  });

  test("the user's later message in a child becomes a row; the first prompt doesn't", async () => {
    const child = first({ namedAtLaunch: true, sessionStartAt: iso(-100) });
    const tail = await readTail(fileOf(lines), { ownSessionId: "own", typed: true });
    const k = addTypedRows(EMPTY_KEPT, "root/app-x/child.jsonl", "child", withoutChildBrief(tail.typed ?? [], child));
    expect(k.rows.map((r) => r.text)).toEqual(["Also add a test"]);
  });

  test("right after a message is sent, the child's first prompt isn't sent; the user's later one is", async () => {
    const child = first({ namedAtLaunch: true, sessionStartAt: iso(-100) });
    // The child's first turn is still running: no reply yet, the turn began at the first prompt
    const running = await readTail(fileOf([prompt(0, "# Task: app-x", "human")]), { ownSessionId: "own", typed: true });
    expect(sentAsk(EMPTY_KEPT, "root/app-x/child.jsonl", withoutChildBrief(running.typed ?? [], child), { turnFrom: T0 })).toBeUndefined();
    // The user typed into the child while it works
    const typing = await readTail(fileOf([...lines, prompt(240_000, "Stop and report", "human")]), { ownSessionId: "own", typed: true });
    const ask = sentAsk(EMPTY_KEPT, "root/app-x/child.jsonl", withoutChildBrief(typing.typed ?? [], child), { turnFrom: T0 });
    expect(ask?.messages.map((m) => m.text)).toEqual(["Also add a test", "Stop and report"]);
  });
});

describe("kept rows made from a child's first prompt are dropped", () => {
  const CHILD = "root/app-x/child.jsonl";
  const OTHER = "root/app-x/other.jsonl";
  const brief = { at: T0, text: "# Task: app-x" };
  const later = { at: T0 + 120_000, text: "Also add a test" };

  test("the typed row goes, the child's later rows and other sessions' stay", () => {
    let k = addTypedRows(EMPTY_KEPT, CHILD, "child", [brief, later]);
    k = addTypedRows(k, OTHER, "other", [brief]);
    const after = dropChildBriefRows(k, CHILD, T0);
    expect(after.rows.map((r) => [r.viewId, r.text])).toEqual([
      [CHILD, "Also add a test"],
      [OTHER, "# Task: app-x"],
    ]);
    expect(dropChildBriefRows(after, CHILD, T0)).toBe(after);
  });

  test("the rows the AI added from a turn that started with it go; a later turn's stay", () => {
    let k = addTypedRows(EMPTY_KEPT, CHILD, "child", [brief]);
    const ask1 = turnAsk(k, CHILD, T0 + 60_000, [brief], [], [])!;
    k = applyAnswer(k, {
      viewId: CHILD,
      session: "child",
      replyAt: T0 + 60_000,
      turnKey: "k1",
      ask: ask1,
      answer: { added: [{ text: "Task app-x", state: "open", reply: "" }, { text: "Report back", state: "open", reply: "" }], updates: [], links: [], folded: 0 },
    });
    k = addTypedRows(k, CHILD, "child", [brief, later]);
    const ask2 = turnAsk(k, CHILD, T0 + 180_000, [brief, later], [], [])!;
    k = applyAnswer(k, {
      viewId: CHILD,
      session: "child",
      replyAt: T0 + 180_000,
      turnKey: "k2",
      ask: ask2,
      answer: { added: [{ text: "Add a test", state: "open", reply: "" }], updates: [], links: [], folded: 0 },
    });
    expect(k.rows.map((r) => r.text).sort()).toEqual(["Add a test", "Report back", "Task app-x"]);
    const after = dropChildBriefRows(k, CHILD, T0);
    expect(after.rows.map((r) => r.text)).toEqual(["Add a test"]);
    expect(after.answered).toEqual(k.answered);
    expect(after.seenUntil).toEqual(k.seenUntil);
  });

  test("the rows added right after it was sent (kept before this fix) go; those from the user's later message stay", () => {
    let k = addTypedRows(EMPTY_KEPT, CHILD, "child", [brief]);
    const ask1 = sentAsk(k, CHILD, [brief], { turnFrom: T0 })!;
    k = applySentAnswer(k, { viewId: CHILD, session: "child", ask: ask1, answer: { added: [{ text: "Task app-x" }, { text: "Report back" }], updates: [], folded: 0 } });
    k = addTypedRows(k, CHILD, "child", [later]);
    const ask2 = sentAsk(k, CHILD, [brief, later], { turnFrom: T0 })!;
    expect(ask2.messages).toEqual([later]);
    k = applySentAnswer(k, { viewId: CHILD, session: "child", ask: ask2, answer: { added: [{ text: "Add a test" }], updates: [], folded: 0 } });
    expect(k.rows.map((r) => r.id.slice(0, 2))).toEqual(["s:", "s:", "s:"]);
    expect(dropChildBriefRows(k, CHILD, T0).rows.map((r) => r.text)).toEqual(["Add a test"]);
  });

  test("the transcripts read: each Claude Code session the rows name, once, from its watched folder", () => {
    const row = (viewId: string, id: string): RequestRow => ({ id, viewId, session: "s", text: "x", ai: "typed", at: 1, links: [] });
    const k = {
      ...EMPTY_KEPT,
      rows: [row(CHILD, "t:1"), row(CHILD, "t:2"), row("default:codex/2026/11/x.jsonl", "t:3"), row("gone/app-x/y.jsonl", "t:4")],
    };
    const roots = [
      { id: "root", kind: "claude", path: "/home/u/.claude/projects/" },
      { id: "default:codex", kind: "codex", path: "/home/u/.codex/sessions" },
    ];
    expect(keptTranscripts(k, roots)).toEqual([{ viewId: CHILD, path: "/home/u/.claude/projects/app-x/child.jsonl" }]);
  });
});
