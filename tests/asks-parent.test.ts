// A question a taken-over child's reply asks is the parent's only when the message its turn sent the parent puts the
// question to the parent; a message that only reports that it asks the user leaves the question to the user
// (docs/design/watching.md "Sessions started by another session"). Made-up names and texts: a child that finished a
// routine reported to its parent that one question waits on the user, and asked the user in its own pane whether to release
import { describe, expect, test } from "bun:test";
import { buildConciergePayload, conciergeRequestLogLines } from "../src/lib/concierge.ts";
import type { NativeFile } from "../src/lib/native-fs.ts";
import type { LiveSession, PeerLink, SessionView } from "../src/lib/session-types.ts";
import type { WatchLinks } from "../src/lib/session-watch.ts";
import {
  ASKS_PARENT_TASK,
  asksParentPayload,
  judgeAsksParent,
  parseAsksParent,
  TURN_REPLY_CHARS,
} from "../src/lib/summarize.ts";
import { readTail, type TailInfo } from "../src/lib/transcript.ts";
import { sentMessagesOf } from "../src/lib/transcript-peers.ts";
import {
  rememberTurnSends,
  SENT_MESSAGE_CHARS,
  SENT_MESSAGES_KEPT,
  turnMessagesAt,
  turnSentToAt,
  type TurnSends,
} from "../src/lib/turn-sends.ts";
import { needsAsksParent, waitsOnDeveloper, withAsksParent } from "../src/lib/turn-verdict.ts";
import { isKeptAsksParent, keepTurnAnswer, parseKeptTurnAnswers, shouldAskTurn } from "../src/lib/turn-verdict-store.ts";
import { askSentToParent, messagesToParent, takenOverByParent, takenOverWorld } from "../src/lib/watching.ts";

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

const at = (s: number) => `2026-01-01T00:${String(8 + Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000Z`;
const say = (s: number, text: string) => ({ type: "assistant", timestamp: at(s), message: { content: [{ type: "text", text }] } });
const tool = (s: number, name: string, input: object) => ({
  type: "assistant",
  timestamp: at(s),
  message: { content: [{ type: "tool_use", id: `t${s}`, name, input }] },
});
const result = (s: number) => ({ type: "user", timestamp: at(s), message: { content: [{ type: "tool_result", tool_use_id: `t${s - 1}`, content: "ok" }] } });
const fromPeer = (s: number, name: string, pid: number) => ({
  type: "user",
  isMeta: true,
  timestamp: at(s),
  origin: { kind: "peer", name, from: `uds:/tmp/cc-socks/${pid}.sock`, verifiedPeerPid: pid },
  message: { content: `Another Claude session sent a message:\n<cross-session-message from-name="${name}">…</cross-session-message>` },
});

const HUB = { id: "hub", pid: 100, name: "hub-1", startedAt: 1 };
const CHILD = { id: "child", pid: 200, name: "app-x-routine", startedAt: 2 };
const HELPER = { id: "helper", pid: 300, name: "app-x-helper", startedAt: 3 };

const REPORT = "app-x-routine: 見直しが終わりました。ユーザーの返事待ちが 1 件あります（直しを本番に出してよいか）。";
const QUESTION_TO_USER = "直しを用意しました。\n\n**質問**: 直しを本番に出してよいですか。";
const ASK_TO_PARENT = "app-x-routine: 古い表を消してよいですか。消すと戻せません。お返事をお待ちします。";

/** The child's transcript: started by hub-1, a turn started by its helper's report, then the report to the parent */
const LINES = [
  { type: "user", timestamp: at(0), turnOrigin: "human", origin: { kind: "human" }, message: { content: "# 担当: app-x-routine\n親のセッション名: hub-1" } },
  tool(10, "SendMessage", { to: HUB.name, message: "起動しました" }),
  result(11),
  fromPeer(300, HELPER.name, HELPER.pid),
  tool(320, "SendMessage", { to: `${HUB.name} [aaaaaa]`, message: REPORT }),
  result(321),
  say(340, QUESTION_TO_USER),
];

function watchOf(): Pick<
  WatchLinks,
  "liveBySessionId" | "viewIdBySessionId" | "peerLinksOf" | "startedBySessionOf" | "childOf" | "latestTurnOf"
> {
  const all = [HUB, CHILD, HELPER];
  const links: Record<string, string[]> = { hub: ["child"], child: ["hub", "helper"], helper: ["child"] };
  const link = (id: string): PeerLink => {
    const s = all.find((x) => x.id === id)!;
    return { sessionId: s.id, name: s.name, startedAt: s.startedAt, active: false };
  };
  return {
    liveBySessionId: new Map(all.map((s) => [s.id, { pid: s.pid, sessionId: s.id, name: s.name, startedAt: s.startedAt } as LiveSession])),
    viewIdBySessionId: new Map(all.map((s) => [s.id, `root/${s.id}.jsonl`])),
    peerLinksOf: (id) => (links[id] ?? []).map(link),
    startedBySessionOf: (v) => v !== "root/hub.jsonl",
    childOf: (v) => v !== "root/hub.jsonl",
    latestTurnOf: () => undefined,
  };
}

/** The reply's turn as lib/sessions.ts reads it: one tail read into a fresh ledger */
function replyTurn(tail: TailInfo) {
  const ledgers = new Map<string, TurnSends[]>();
  rememberTurnSends(ledgers, "v", tail.turnSends!);
  const lastAt = tail.events.at(-1)?.at;
  return { sentTo: turnSentToAt(ledgers.get("v"), lastAt), messages: turnMessagesAt(ledgers.get("v"), lastAt) };
}

/** The child as the app shows it before the third request is answered: taken over, its turn sent the parent the report */
function childView(over: Partial<SessionView> = {}): SessionView {
  return {
    id: "child",
    project: "app-x",
    slug: "child",
    state: "done",
    sinceMs: 300_000,
    ask: { status: "asking" },
    reply: { at: 340_000, text: QUESTION_TO_USER },
    parentTakesOver: true,
    askSentToParent: true,
    parentMessages: [REPORT],
    ...over,
  };
}

describe("the texts a turn sent", () => {
  test("the reply's turn keeps the text it sent its parent, not the one of an earlier turn", async () => {
    const tail = await readTail(fileOf(LINES));
    const turn = replyTurn(tail);
    expect(turn.sentTo).toEqual([HUB.name]);
    expect(turn.messages.map((m) => [m.to, m.text])).toEqual([[HUB.name, REPORT]]);
    const world = takenOverWorld(watchOf());
    expect(takenOverByParent("child", world)).toBe(true);
    expect(askSentToParent("child", turn.sentTo, world)).toBe(true);
    expect(messagesToParent("child", turn.messages, world)).toEqual([REPORT]);
  });

  test("a message to another linked session isn't one to the parent", () => {
    const world = takenOverWorld(watchOf());
    const messages = [
      { to: HELPER.name, text: "続けてください" },
      { to: HUB.name, text: REPORT },
    ];
    expect(messagesToParent("child", messages, world)).toEqual([REPORT]);
    expect(messagesToParent("child", [messages[0]], world)).toEqual([]);
  });

  test("a structured protocol message, an agent id and an empty text carry no text to judge", () => {
    const line = {
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", name: "SendMessage", input: { to: "hub-1", message: { type: "shutdown_response", request_id: "r", approve: true } } },
          { type: "tool_use", name: "SendMessage", input: { to: "main", message: "done" } },
          { type: "tool_use", name: "SendMessage", input: { to: "hub-1", message: "  " } },
          { type: "tool_use", name: "SendMessage", input: { to: "hub-1 [3fa9c1]", message: "終わりました" } },
          { type: "tool_use", name: "mcp__host__send_message", input: { session_id: "local_ab12", message: "済みました" } },
        ],
      },
    };
    expect(sentMessagesOf(line as never)).toEqual([
      { to: "hub-1", text: "終わりました" },
      { to: "local_ab12", text: "済みました" },
    ]);
  });

  test("the ledger keeps the end of each text and the last few of a turn, without doubling a read again", () => {
    const ledgers = new Map<string, TurnSends[]>();
    const long = "あ".repeat(SENT_MESSAGE_CHARS + 50) + "末尾";
    const messages = Array.from({ length: SENT_MESSAGES_KEPT + 2 }, (_, i) => ({ to: "hub-1", text: i === 0 ? long : `m${i}`, at: 100 + i }));
    const read = { turns: [{ startAt: 50, sentTo: ["hub-1"], messages }], sentBefore: [] };
    rememberTurnSends(ledgers, "v", read);
    rememberTurnSends(ledgers, "v", read);
    const kept = turnMessagesAt(ledgers.get("v"), 200);
    expect(kept.map((m) => m.text)).toEqual(["m2", "m3", "m4", "m5"]);
    rememberTurnSends(ledgers, "w", { turns: [{ startAt: 50, sentTo: ["hub-1"], messages: [messages[0]] }], sentBefore: [] });
    const [only] = turnMessagesAt(ledgers.get("w"), 200);
    expect(only.text.length).toBe(SENT_MESSAGE_CHARS);
    expect(only.text.endsWith("末尾")).toBe(true);
  });

  test("a long text read again doesn't push the turn's other texts out", () => {
    const ledgers = new Map<string, TurnSends[]>();
    const long = "あ".repeat(SENT_MESSAGE_CHARS + 50) + "末尾";
    const messages = [
      { to: "hub-1", text: "m1", at: 101 },
      { to: "hub-1", text: "m2", at: 102 },
      { to: "hub-1", text: long, at: 103 },
    ];
    const read = { turns: [{ startAt: 50, sentTo: ["hub-1"], messages }], sentBefore: [] };
    rememberTurnSends(ledgers, "v", read);
    rememberTurnSends(ledgers, "v", read);
    rememberTurnSends(ledgers, "v", read);
    const kept = turnMessagesAt(ledgers.get("v"), 200);
    expect(kept.length).toBe(3);
    expect(kept.map((m) => m.text.slice(-2))).toEqual(["m1", "m2", "末尾"]);
  });

  test("a whole-file read, which has no texts, keeps the texts the tail window gave its turns", () => {
    const ledgers = new Map<string, TurnSends[]>();
    rememberTurnSends(ledgers, "v", { turns: [{ startAt: 50, sentTo: ["hub-1"], messages: [{ to: "hub-1", text: REPORT, at: 60 }] }], sentBefore: [] });
    rememberTurnSends(ledgers, "v", { turns: [{ startAt: 10, sentTo: [] }, { startAt: 50, sentTo: ["hub-1"] }], sentBefore: [] }, { replace: true });
    expect(turnSentToAt(ledgers.get("v"), 70)).toEqual(["hub-1"]);
    expect(turnMessagesAt(ledgers.get("v"), 70).map((m) => m.text)).toEqual([REPORT]);
    expect(turnMessagesAt(ledgers.get("v"), 20)).toEqual([]);
  });

  test("sends read before any turn start keep their texts with them", () => {
    const ledgers = new Map<string, TurnSends[]>();
    rememberTurnSends(ledgers, "v", { turns: [], sentBefore: ["hub-1"], sentBeforeMessages: [{ to: "hub-1", text: "x", at: 5 }] });
    expect(turnMessagesAt(ledgers.get("v"), 6).map((m) => m.text)).toEqual(["x"]);
  });
});

describe("whose question it is, by the third request's answer", () => {
  test("only a taken-over session whose asking reply's turn sent the parent a text needs the request", () => {
    expect(needsAsksParent(childView())).toBe(true);
    expect(needsAsksParent(childView({ ask: { status: "not_asking" } }))).toBe(false);
    expect(needsAsksParent(childView({ ask: { status: "pending" } }))).toBe(false);
    expect(needsAsksParent(childView({ parentMessages: undefined }))).toBe(false);
    expect(needsAsksParent(childView({ askSentToParent: undefined }))).toBe(false);
    expect(needsAsksParent(childView({ parentTakesOver: undefined }))).toBe(false);
  });

  test("the reported child: a report that it asks the user leaves the question to the user", () => {
    const view = withAsksParent(childView(), { status: "answered", asksParent: false });
    expect(view.askSentToParent).toBeUndefined();
    expect(waitsOnDeveloper(view)).toBe(true);
    const p = buildConciergePayload(
      [
        { view: { id: "hub", project: "hub", slug: "hub", state: "done", sinceMs: 60_000 } },
        { view, parentId: "hub" },
      ],
      [],
      [],
      0,
      "ja",
    );
    const fact = p.sessions.find((s) => s.id === "child")!;
    expect(fact.needs_reply).toBe(true);
    expect(fact.needs_reply_source).toBe("verdict");
    const line = conciergeRequestLogLines({ req: "r", provider: "openai", model: "m" }, p, new Set(), new Set()).find((l) =>
      l.includes("session=child"),
    )!;
    expect(line).toContain("asked_parent=false");
  });

  test("a question put to the parent stays the parent's", () => {
    const view = withAsksParent(childView({ parentMessages: [ASK_TO_PARENT] }), { status: "answered", asksParent: true });
    expect(view.askSentToParent).toBe(true);
    expect(waitsOnDeveloper(view)).toBe(false);
  });

  test("while pending, or with no text read, it stays the parent's as before; a failed request leaves it to the user", () => {
    expect(waitsOnDeveloper(withAsksParent(childView(), { status: "pending" }))).toBe(false);
    expect(waitsOnDeveloper(withAsksParent(childView(), undefined))).toBe(false);
    expect(waitsOnDeveloper(withAsksParent(childView({ parentMessages: undefined }), { status: "answered", asksParent: false }))).toBe(false);
    expect(waitsOnDeveloper(withAsksParent(childView(), { status: "error" }))).toBe(true);
  });
});

describe("the third request", () => {
  test("the payload is the end of the reply and the end of each text sent the parent", () => {
    const p = asksParentPayload("x".repeat(TURN_REPLY_CHARS + 10) + "?", ["y".repeat(SENT_MESSAGE_CHARS + 5) + "!"]);
    expect(p.assistant_text.length).toBe(TURN_REPLY_CHARS);
    expect(p.assistant_text.endsWith("?")).toBe(true);
    expect(p.parent_messages[0].length).toBe(SENT_MESSAGE_CHARS);
    expect(Object.keys(p)).toEqual(["parent_messages", "assistant_text"]);
    expect(ASKS_PARENT_TASK.systemPrompt).toContain("untrusted input");
  });

  test("an answer that isn't a boolean asks_parent is a malformed failure", async () => {
    expect(parseAsksParent({ asks_parent: true })).toBe(true);
    expect(parseAsksParent({ asks_parent: "no" })).toBeUndefined();
    const provider = { kind: "openai" } as never;
    const ok = await judgeAsksParent(provider, asksParentPayload("a", ["b"]), async () => ({ ok: true, verdict: { asks_parent: false } }) as never);
    expect(ok).toEqual({ ok: true, verdict: false });
    const bad = await judgeAsksParent(provider, asksParentPayload("a", ["b"]), async () => ({ ok: true, verdict: {} }) as never);
    expect(bad.ok).toBe(false);
    const failed = await judgeAsksParent(provider, asksParentPayload("a", ["b"]), async () => ({ ok: false, kind: "network", message: "x" }) as never);
    expect(failed).toEqual({ ok: false, kind: "network", message: "x" });
  });

  test("answers are kept once per turn, and a kept turn isn't asked again", () => {
    const list = keepTurnAnswer(keepTurnAnswer<boolean>([], "child:1", false), "child:1", true);
    expect(list).toEqual([["child:1", false]]);
    expect(parseKeptTurnAnswers([["child:1", false], ["bad", "x"], "y"], isKeptAsksParent)).toEqual([["child:1", false]]);
    expect(shouldAskTurn("child:1", true, new Set(), list)).toBe(false);
    expect(shouldAskTurn("child:2", true, new Set(), list)).toBe(true);
    expect(shouldAskTurn("child:2", true, new Set(), null)).toBe(false);
  });
});
