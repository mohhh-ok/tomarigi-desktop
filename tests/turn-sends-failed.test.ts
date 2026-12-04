// A message that wasn't sent (SendMessage's result says success false, or the tool result is an error) handed nothing:
// the turn didn't send it (docs/design/concierge.md "Concierge", Order, (b)). The scene: a parent watching a child that
// still runs in the background finished work the user typed, tried twice to message a session that had closed, and
// ended its turn. Before, the unsent name didn't resolve, counted as a watched session, and the turn never read as a
// result while watching
import { describe, expect, test } from "bun:test";
import { readTail } from "../src/lib/transcript.ts";
import { rememberTurnSends, turnMessagesAt, turnSentToAt, type TurnSends } from "../src/lib/turn-sends.ts";
import { turnAfterWatch } from "../src/lib/watching.ts";
import { fileOf } from "./helpers/native-file.ts";

const BASE = Date.parse("2026-01-01T10:00:00.000Z");
const at = (ms: number) => new Date(BASE + ms).toISOString();

const PROMPT = { type: "user", timestamp: at(0), turnOrigin: "human", origin: { kind: "human" }, message: { content: "古い記述を消して" } };
const send = (ms: number, id: string, to: string) => ({
  type: "assistant",
  timestamp: at(ms),
  message: { content: [{ type: "tool_use", id, name: "SendMessage", input: { to, message: "110 行の決まりを消してください" } }] },
});
const unsent = (ms: number, id: string, to: string) => ({
  type: "user",
  timestamp: at(ms),
  toolUseResult: { success: false, message: `No agent named '${to}' is reachable.` },
  message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: '{"success":false}' }] }] },
});
const errored = (ms: number, id: string) => ({
  type: "user",
  timestamp: at(ms),
  message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: "InputValidationError" }] },
});
const sent = (ms: number, id: string) => ({
  type: "user",
  timestamp: at(ms),
  toolUseResult: { success: true, message: "sent" },
  message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: '{"success":true}' }] }] },
});
const REPLY = { type: "assistant", timestamp: at(60_000), message: { content: [{ type: "text", text: "消しました。push してよければ指示してください。" }] } };
const REPLY_AT = BASE + 60_000;

const CHILD = { sessionId: "child", startedAt: BASE - 3_600_000 };
const world = {
  sessionOf: (name: string) => (name === "child-daily" ? "child" : name === "other-daily" ? "other" : undefined),
  senderIs: () => "other" as const,
};

async function ledgerOf(lines: object[][]): Promise<TurnSends[]> {
  const ledgers = new Map<string, TurnSends[]>();
  for (const part of lines) rememberTurnSends(ledgers, "parent", (await readTail(fileOf(part))).turnSends!);
  return ledgers.get("parent") ?? [];
}

describe("a send that failed isn't a send", () => {
  test("two unsent messages to a closed session: the turn sent nothing, so it reads as a result while watching", async () => {
    const ledger = await ledgerOf([
      [PROMPT, send(10_000, "s1", "gone-daily"), unsent(10_200, "s1", "gone-daily"), send(15_000, "s2", "gone-daily"), unsent(15_200, "s2", "gone-daily"), REPLY],
    ]);
    expect(turnSentToAt(ledger, REPLY_AT)).toEqual([]);
    expect(turnMessagesAt(ledger, REPLY_AT)).toEqual([]);
    expect(turnAfterWatch(REPLY_AT, ledger, [CHILD], world)).toBe(true);
  });

  test("a tool result that is an error is unsent too", async () => {
    const ledger = await ledgerOf([[PROMPT, send(10_000, "s1", "gone-daily"), errored(10_200, "s1"), REPLY]]);
    expect(turnSentToAt(ledger, REPLY_AT)).toEqual([]);
  });

  test("a send to the watched child that went through still counts", async () => {
    const ledger = await ledgerOf([[PROMPT, send(10_000, "s1", "child-daily"), sent(10_200, "s1"), REPLY]]);
    expect(turnSentToAt(ledger, REPLY_AT)).toEqual(["child-daily"]);
    expect(turnAfterWatch(REPLY_AT, ledger, [CHILD], world)).toBe(false);
  });

  test("a send whose result isn't read yet counts (the safe side)", async () => {
    const ledger = await ledgerOf([[PROMPT, send(10_000, "s1", "gone-daily")]]);
    expect(turnSentToAt(ledger, BASE + 10_000)).toEqual(["gone-daily"]);
  });

  test("a failed try and a later one that went through to the same name: sent", async () => {
    const ledger = await ledgerOf([
      [PROMPT, send(10_000, "s1", "child-daily"), unsent(10_200, "s1", "child-daily"), send(15_000, "s2", "child-daily"), sent(15_200, "s2"), REPLY],
    ]);
    expect(turnSentToAt(ledger, REPLY_AT)).toEqual(["child-daily"]);
  });

  test("reads that overlap: one before the result, one after it", async () => {
    const before = [PROMPT, send(10_000, "s1", "gone-daily")];
    const ledger = await ledgerOf([before, [...before, unsent(10_200, "s1", "gone-daily"), REPLY]]);
    expect(turnSentToAt(ledger, REPLY_AT)).toEqual([]);
    expect(turnAfterWatch(REPLY_AT, ledger, [CHILD], world)).toBe(true);
  });

  test("a send to another session that went through doesn't rule the turn out", async () => {
    const ledger = await ledgerOf([[PROMPT, send(10_000, "s1", "other-daily"), sent(10_200, "s1"), REPLY]]);
    expect(turnAfterWatch(REPLY_AT, ledger, [CHILD], world)).toBe(true);
  });
});
