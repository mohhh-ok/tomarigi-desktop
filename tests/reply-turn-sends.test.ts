// The question a child's reply asks reaches its parent when the reply's own turn sent the parent a message, read from
// the ledger of what each turn sent (docs/design/watching.md "Sessions started by another session"). The scene is the reported
// one, with made-up names: a child started by another session reviewed branches in a turn 270 lines long, sent its parent
// the report and its questions with SendMessage, ended its turn with「確認したいこと（返事待ち）」, and its parent's
// answer arrived 4 seconds later as a meta line starting the next turn. The prompt of that turn was out of the tail
// window, and the parent's answer started a new turn that had sent nothing, so the app took the question as the user's,
// the concierge advised replying to it, and it was read aloud
import { describe, expect, test } from "bun:test";
import { buildConciergePayload, dropReason } from "../src/lib/concierge.ts";
import type { FoundEntry } from "../src/lib/session-types.ts";
import { pruneCaches, turnSendsCache } from "../src/lib/session-store.ts";
import { readTail, TAIL_BYTES, type TailInfo } from "../src/lib/transcript.ts";
import { firstMessagesTo, rememberTurnSends, sendsLookupAt, turnSendsOfScan, turnSentToAt, TURN_SENDS_KEPT, type TurnSends } from "../src/lib/turn-sends.ts";
import type { LiveSession } from "../src/lib/session-types.ts";
import { waitsOnDeveloper } from "../src/lib/turn-verdict.ts";
import { askSentToParent, peerLookup, takenOverByParent, takenOverWorld } from "../src/lib/watching.ts";
import { fileOf } from "./helpers/native-file.ts";
import { atFrom, sendMessageLine } from "./helpers/transcript-lines.ts";
import { turnStarterOf } from "../src/lib/transcript-peers.ts";
import { DESKTOP_CHILD, DESKTOP_USER, takenOverChildView, watchScene, type Scene } from "./helpers/watch-scene.ts";


const BASE = Date.parse("2026-01-01T11:14:16.169Z");
const at = atFrom(BASE);
const PARENT = { id: "parent", pid: 100, name: "hub-19", startedAt: BASE - 3_600_000 };
const CHILD = { id: "child", pid: 200, name: "hub-branch-review", startedAt: BASE - 2_000 };

const FIRST = {
  type: "user",
  timestamp: at(0),
  turnOrigin: "human",
  origin: { kind: "human" },
  message: { content: "# 担当: branch-review\n\n残っている 4 本のブランチを見直してください" },
};
const send = (ms: number, id: string) => sendMessageLine(at(ms), id, PARENT.name, "見直しの結果と、決めてほしいこと 3 点");
const sendResult = (ms: number, id: string) => ({
  type: "user",
  timestamp: at(ms),
  message: { content: [{ type: "tool_result", tool_use_id: id, content: '{"success":true}' }] },
});
// The turn's work between its first message and its report: commands with long output, more than the tail window
const WORK = Array.from({ length: 135 }, (_, i) => [
  { type: "assistant", timestamp: at(10_000 + i * 1_200), message: { content: [{ type: "tool_use", id: `b${i}`, name: "Bash", input: { command: `git log --oneline main..branch-${i}` } }] } },
  { type: "user", timestamp: at(10_600 + i * 1_200), message: { content: [{ type: "tool_result", tool_use_id: `b${i}`, content: "x".repeat(1_000) }] } },
]).flat();
const REPLY = {
  type: "assistant",
  timestamp: at(190_453),
  message: { content: [{ type: "text", text: "調べた結果をまとめました。\n\n確認したいこと（返事待ち）:\n1. 次の版上げ\n2. 取り込む時期\n3. 監視の設定" }] },
};
const TURN_END = { type: "system", subtype: "turn_duration", timestamp: at(191_060) };
const ANSWER = {
  type: "user",
  isMeta: true,
  timestamp: at(195_337),
  turnOrigin: "peer",
  origin: { kind: "peer", name: PARENT.name, from: `uds:/tmp/cc-socks/${PARENT.pid}.sock`, verifiedPeerPid: PARENT.pid },
  message: { content: `Another Claude session sent a message:\n<cross-session-message from-name="${PARENT.name}">3 点はこう決めます</cross-session-message>` },
};
/** The child's transcript, in the shape of the reported one */
const LINES = [FIRST, send(9_032, "s1"), sendResult(9_300, "s1"), ...WORK, send(179_194, "s2"), sendResult(179_469, "s2"), REPLY, TURN_END, ANSWER];
const UP_TO_REPLY = LINES.length - 1;

const SCENE: Scene = {
  sessions: { parent: { ...PARENT, first: DESKTOP_USER }, child: { ...CHILD, first: DESKTOP_CHILD } },
  links: [["parent", "child"]],
};
const watchOf = () => watchScene(0).watchOf(SCENE);

/** The reply turn's sends as lib/sessions.ts reads them, after adding this scan's tail to the ledger */
function replySentTo(ledgers: Map<string, TurnSends[]>, tail: TailInfo): string[] | undefined {
  rememberTurnSends(ledgers, "child", tail.turnSends!);
  return turnSentToAt(ledgers.get("child"), tail.events.at(-1)?.at);
}

/** The child as the app shows it to the concierge once its turn ended asking */
const childView = (sentToParent: boolean) =>
  takenOverChildView({ project: "hub", sinceMs: 3_000, ...(sentToParent && { askSentToParent: true as const }) });

describe("the reported child that asked its parent at the end of a long turn", () => {
  test("the tail window doesn't reach the turn's prompt", async () => {
    const file = fileOf(LINES.slice(0, UP_TO_REPLY));
    expect(file.size).toBeGreaterThan(TAIL_BYTES);
    const tail = await readTail(file);
    expect(tail.turnSends!.turns).toEqual([]);
    expect(tail.turnSends!.sentBefore).toEqual([PARENT.name]);
  });

  test("(A) right after its reply: the window misses the prompt, but the turn's message to the parent counts", async () => {
    const ledgers = new Map<string, TurnSends[]>();
    // The app was running all along: earlier scans saw the prompt and the first message
    rememberTurnSends(ledgers, "child", (await readTail(fileOf(LINES.slice(0, 3)))).turnSends!);
    expect(replySentTo(ledgers, await readTail(fileOf(LINES.slice(0, UP_TO_REPLY))))).toEqual([PARENT.name]);
    expect(askSentToParent("child", [PARENT.name], takenOverWorld(watchOf()))).toBe(true);
  });

  test("(B) the parent's answer starts the next turn before the child writes: the reply's turn still sent it", async () => {
    const ledgers = new Map<string, TurnSends[]>();
    rememberTurnSends(ledgers, "child", (await readTail(fileOf(LINES.slice(0, 3)))).turnSends!);
    const tail = await readTail(fileOf(LINES));
    // The answer is a meta line: the bird stays done on the reply
    expect(tail.events.at(-1)?.kind).toBe("assistant_text");
    expect(tail.turnSends!.turns.map((t) => t.startAt)).toEqual([Date.parse(ANSWER.timestamp)]);
    const sentTo = replySentTo(ledgers, tail);
    expect(sentTo).toEqual([PARENT.name]);

    const world = takenOverWorld(watchOf());
    expect(takenOverByParent("child", world)).toBe(true);
    expect(askSentToParent("child", sentTo, world)).toBe(true);
    const child = childView(true);
    expect(waitsOnDeveloper(child)).toBe(false);
    const p = buildConciergePayload(
      [{ view: { id: "parent", project: "hub", slug: "parent", state: "done", sinceMs: 15_000 } }, { view: child, parentId: "parent" }],
      [],
      [],
      0,
      "ja",
    );
    const fact = p.sessions.find((s) => s.id === "child")!;
    expect(fact.needs_reply).toBe(false);
    expect(fact.parent_takes_over).toBe(true);
    // The advice that was read aloud is dropped
    expect(dropReason({ line: "3点の判断を返信", targetId: "child" }, "reply", p.sessions)).toBe("parent_takes_over");
  });

  test("the app started mid-turn: an empty ledger and a window from the middle of the turn still count the message", async () => {
    const ledgers = new Map<string, TurnSends[]>();
    expect(replySentTo(ledgers, await readTail(fileOf(LINES)))).toEqual([PARENT.name]);
  });

  test("the app started mid-turn and the only message was before the window: the whole-file read gives it", async () => {
    const lines = [FIRST, send(9_032, "s1"), sendResult(9_300, "s1"), ...WORK, REPLY, TURN_END, ANSWER];
    const ledgers = new Map<string, TurnSends[]>();
    // scan_peer_names in src-tauri, read from the top on the app's first scan
    rememberTurnSends(
      ledgers,
      "child",
      turnSendsOfScan({
        turnSends: [
          { startAt: FIRST.timestamp, sentTo: [PARENT.name] },
          { startAt: ANSWER.timestamp, sentTo: [] },
        ],
        sentBeforeTurn: [],
      }),
      { replace: true },
    );
    const tail = await readTail(fileOf(lines));
    expect(tail.turnSends!.sentBefore).toEqual([]);
    expect(replySentTo(ledgers, tail)).toEqual([PARENT.name]);
  });

  test("without the ledger's fix, the same facts asked the user (what was reported)", () => {
    const p = buildConciergePayload(
      [{ view: { id: "parent", project: "hub", slug: "parent", state: "done", sinceMs: 15_000 } }, { view: childView(false), parentId: "parent" }],
      [],
      [],
      0,
      "ja",
    );
    const fact = p.sessions.find((s) => s.id === "child")!;
    expect(fact.needs_reply).toBe(true);
    expect(fact.needs_reply_source).toBe("verdict");
  });
});

describe("when the sends are looked up (docs/design/turn-verdicts.md \"Turn verdicts\", Input)", () => {
  test("at the spoken reply when there is one, so a filler's turn after it isn't read in its place", () => {
    expect(sendsLookupAt({ at: 100 }, [{ at: 100 }, { at: 200 }, { at: 300 }])).toBe(100);
  });

  test("at the newest event otherwise", () => {
    expect(sendsLookupAt(undefined, [{ at: 100 }, { at: 300 }])).toBe(300);
    expect(sendsLookupAt(undefined, [])).toBeUndefined();
  });
});

describe("the ledger of what each turn sent", () => {
  test("a reply in a turn that sent nothing, after a turn that messaged the parent, doesn't count", () => {
    const ledgers = new Map<string, TurnSends[]>();
    rememberTurnSends(ledgers, "v", {
      turns: [
        { startAt: 10, sentTo: ["hub-19"] },
        { startAt: 20, sentTo: [] },
      ],
      sentBefore: [],
    });
    expect(turnSentToAt(ledgers.get("v"), 15)).toEqual(["hub-19"]);
    expect(turnSentToAt(ledgers.get("v"), 25)).toEqual([]);
  });

  test("keeps only the last few turns", () => {
    const ledgers = new Map<string, TurnSends[]>();
    for (let i = 0; i < 50; i++) rememberTurnSends(ledgers, "v", { turns: [{ startAt: i, sentTo: [`s${i}`] }], sentBefore: [] });
    expect(ledgers.get("v")?.length).toBe(TURN_SENDS_KEPT);
    expect(turnSentToAt(ledgers.get("v"), 49)).toEqual(["s49"]);
  });

  test("a session that is gone leaves no ledger", () => {
    turnSendsCache.set("root/gone.jsonl", [{ startAt: 1, sentTo: new Set(["hub-19"]), messages: [] }]);
    turnSendsCache.set("root/here.jsonl", [{ startAt: 1, sentTo: new Set(["hub-19"]), messages: [] }]);
    pruneCaches([{ id: "root/here.jsonl", chicks: [] } as unknown as FoundEntry], new Set());
    expect(turnSendsCache.has("root/gone.jsonl")).toBe(false);
    expect(turnSendsCache.has("root/here.jsonl")).toBe(true);
    turnSendsCache.clear();
  });
});

describe("the first message sent to each linked session (the Requests tab's request)", () => {
  // Read by the rule every other send is read with (peerLookup): a desktop app id first, then a name
  const live = [
    { pid: 1, sessionId: "w1", name: "worker", startedAt: 0 },
    { pid: 2, sessionId: "w2", name: "other", hostSessionId: "local_w2", startedAt: 0 },
    { pid: 3, sessionId: "w3", name: "local_w2", startedAt: 0 },
  ] as LiveSession[];
  const sessionOf = (trace: string) => peerLookup(live)(trace)?.sessionId;
  const ledger: TurnSends[] = [
    { startAt: 0, sentTo: new Set(), messages: [{ to: "local_w2", text: "second task", at: 20 }, { to: "worker", text: "later", at: 30 }] },
    { startAt: -Infinity, sentTo: new Set(), messages: [{ to: "worker", text: "first task", at: 10 }] },
  ];

  test("each peer's earliest, its desktop app id winning over a name that equals it", () => {
    expect(firstMessagesTo([{ sessionId: "w1" }, { sessionId: "w2" }, { sessionId: "w3" }], ledger, sessionOf)).toEqual({
      w1: { text: "first task", at: 10 },
      w2: { text: "second task", at: 20 },
    });
  });

  test("a send to a session not linked, or to no live session, gives nothing", () => {
    expect(firstMessagesTo([{ sessionId: "w3" }], ledger, sessionOf)).toBeUndefined();
    expect(firstMessagesTo([{ sessionId: "w1" }], [{ startAt: 0, sentTo: new Set(), messages: [{ to: "gone", text: "x", at: 1 }] }], sessionOf)).toBeUndefined();
  });
});

describe("who started each turn is kept in the ledger (docs/design/concierge.md \"Concierge\", Order)", () => {
  const peer = { kind: "peer" as const, name: "child-job", pid: 42 };
  const at = Date.parse("2026-01-01T00:00:10.000Z");
  test("a scan's starter is kept, and a whole-file read without it keeps the one read before", () => {
    const ledgers = new Map<string, TurnSends[]>();
    rememberTurnSends(ledgers, "v", turnSendsOfScan({ turnSends: [{ startAt: "2026-01-01T00:00:10.000Z", sentTo: [], starter: peer }] }));
    expect(ledgers.get("v")?.[0].starter).toEqual(peer);
    rememberTurnSends(ledgers, "v", { turns: [{ startAt: at, sentTo: [] }], sentBefore: [] }, { replace: true });
    expect(ledgers.get("v")?.[0].starter).toEqual(peer);
  });

  test("turnStarterOf reads a typed prompt, another session's message, and a notification as turn_starter does", () => {
    const typed = { type: "user", turnOrigin: "human", message: { content: "x" } };
    const fromPeer = {
      type: "user",
      isMeta: true,
      turnOrigin: "peer",
      origin: { kind: "peer", name: "child-job", verifiedPeerPid: 42, from: "uds:/tmp/cc-socks/42.sock" },
      message: { content: "x" },
    };
    const notified = { type: "user", turnOrigin: "task_notification", message: { content: "x" } };
    // Its own subagent's report, which Claude Code writes as a message from another session
    const subagentReport = {
      type: "user",
      isMeta: true,
      turnOrigin: "peer",
      origin: { kind: "peer", from: "a0000000000000001", senderTaskId: "a0000000000000001" },
      message: { content: "[Subagent hand-back] x" },
    };
    expect(turnStarterOf(typed as never)).toEqual({ kind: "typed" });
    expect(turnStarterOf(fromPeer as never)).toEqual({ kind: "peer", name: "child-job", pid: 42, from: "uds:/tmp/cc-socks/42.sock" });
    expect(turnStarterOf(notified as never)).toEqual({ kind: "other" });
    expect(turnStarterOf(subagentReport as never)).toEqual({ kind: "other" });
    expect(turnStarterOf({ type: "assistant", message: { content: [] } } as never)).toBeUndefined();
  });
});
