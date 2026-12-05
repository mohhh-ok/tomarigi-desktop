// A session watching another with a result to read (docs/design/concierge.md "Concierge", Order): a parent watched its
// measuring child (status shell) while it finished other work it was asked for, and was hidden in 「ほか 4 件」 as working
import { describe, expect, test } from "bun:test";
import {
  askConcierge,
  buildConciergePayload,
  dropReason,
  parseConciergeSuggestions,
} from "../src/lib/concierge.ts";
import type { JudgeResult, JudgeTaskDefinition } from "../src/lib/judge.ts";
import { conciergeStatusLines, conciergeStatusOf, MAX_STATUS_LINES } from "../src/lib/concierge-status.ts";
import type { SessionView } from "../src/lib/sessions.ts";
import { withTurnVerdict } from "../src/lib/turn-verdict.ts";
import type { TurnSends } from "../src/lib/turn-sends.ts";
import type { PeerRef, TurnStarter } from "../src/lib/watching-turns.ts";
import { turnAfterWatch } from "../src/lib/watching.ts";

const SEC = 1000;
const MIN = 60 * SEC;
const T = 1_000 * MIN;

const names: Record<string, string> = { "child-job": "N", "other-job": "D" };
const sessionOf = (trace: string) => names[trace];
// A message names its sender; one without a name can't be told from the watched session
const senderIs = (ref: PeerRef, sessionId: string) => {
  const id = ref.name === undefined ? undefined : names[ref.name];
  return id === undefined ? ("unknown" as const) : id === sessionId ? ("self" as const) : ("other" as const);
};
const world = { sessionOf, senderIs };
const NOTIFICATION: TurnStarter = { kind: "other" };
const turn = (startAt: number, sentTo: string[] = [], starter: TurnStarter | null = NOTIFICATION): TurnSends => ({
  startAt,
  sentTo: new Set(sentTo),
  messages: [],
  ...(starter && { starter }),
});

// The child started 76 minutes before; the parent handed it work then, and its last turn began 12 seconds before on its own
// background command's notification and sent nothing
const CHILD = { sessionId: "N", startedAt: T - 76 * MIN };
const HANDED = turn(T - 77 * MIN, ["child-job"]);
const LAST = turn(T - 12 * SEC);

describe("turnAfterWatch: the reply's turn ended after the watching began", () => {
  test("the watcher: the reply's turn started after the child, on a notification, and sent nothing", () => {
    expect(turnAfterWatch(T, [HANDED, LAST], [CHILD], world)).toBe(true);
  });

  test("the turn that handed the work (sent it to the watched session) isn't", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, ["child-job"])], [CHILD], world)).toBe(false);
  });

  test("the turn during which the watched session started isn't", () => {
    expect(turnAfterWatch(T, [HANDED, LAST], [{ sessionId: "N", startedAt: T - 5 * SEC }], world)).toBe(false);
  });

  test("a watched session whose start isn't known counts as started during the turn", () => {
    expect(turnAfterWatch(T, [LAST], [{ sessionId: "N" }], world)).toBe(false);
  });

  test("a send whose name doesn't resolve counts as a send to a watched session", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, ["someone"])], [CHILD], world)).toBe(false);
  });

  test("a send to a session it doesn't watch doesn't count", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, ["other-job"])], [CHILD], world)).toBe(true);
  });

  test("no ledger, a reply before any turn, or a turn whose start wasn't read: not known, so it isn't", () => {
    expect(turnAfterWatch(T, undefined, [CHILD], world)).toBe(false);
    expect(turnAfterWatch(T - 80 * MIN, [HANDED, LAST], [CHILD], world)).toBe(false);
    expect(turnAfterWatch(T, [turn(-Infinity)], [CHILD], world)).toBe(false);
    expect(turnAfterWatch(undefined, [LAST], [CHILD], world)).toBe(false);
  });

  test("watching nobody: it isn't", () => {
    expect(turnAfterWatch(T, [LAST], [], world)).toBe(false);
  });

  test("a turn the watched child's message started isn't, whatever its verdict", () => {
    const fromChild = turn(T - 12 * SEC, [], { kind: "peer", name: "child-job", pid: 42 });
    expect(turnAfterWatch(T, [HANDED, fromChild], [CHILD], world)).toBe(false);
  });

  test("a turn the user typed, or another session's message started, is", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, [], { kind: "typed" })], [CHILD], world)).toBe(true);
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, [], { kind: "peer", name: "other-job" })], [CHILD], world)).toBe(true);
  });

  test("a message whose sender can't be told counts as the watched child's", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, [], { kind: "peer" })], [CHILD], world)).toBe(false);
  });

  test("a turn whose starter wasn't read (a ledger from before it was kept) isn't", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, [], null)], [CHILD], world)).toBe(false);
  });

  test("the watched child's message that arrived while the turn ran doesn't rule it out", () => {
    // Messages arriving mid-turn aren't in the ledger: only the starter is read, and it was a notification
    expect(turnAfterWatch(T, [HANDED, LAST], [CHILD], world)).toBe(true);
  });
});

const view = (id: string, patch: Partial<SessionView> = {}): SessionView => ({
  id,
  project: id,
  slug: id,
  state: "working",
  sinceMs: 1000,
  ...patch,
});

// The watcher as the scan sees it: dozing, watching its child that runs (1), its reply's turn after the watching began
const WATCHER = view("watcher", {
  state: "dozing",
  sinceMs: 9 * MIN,
  watching: 1,
  turnAfterWatch: true,
  reply: { at: T - 9 * MIN, text: "頼まれた件をまとめ終えました。" },
});

describe("withTurnVerdict: a result while watching", () => {
  test("the reply's verdict says it finished work of its own: a result to read, still continuing from watching", () => {
    const v = withTurnVerdict(WATCHER, { continuing: true, finishedOwnWork: true });
    expect(v.continuing).toBe(true);
    expect(v.resultWhileWatching).toBe(true);
  });

  test("finished_own_work no or absent: no result, whatever continuing says", () => {
    for (const continuing of [true, false, undefined]) {
      expect(withTurnVerdict(WATCHER, { continuing, finishedOwnWork: false }).resultWhileWatching).toBeUndefined();
      expect(withTurnVerdict(WATCHER, { continuing }).resultWhileWatching).toBeUndefined();
    }
    expect(withTurnVerdict(WATCHER, undefined).resultWhileWatching).toBeUndefined();
  });

  test("the turn that handed the work: no result, even when the verdict says it finished work of its own", () => {
    const v = withTurnVerdict({ ...WATCHER, turnAfterWatch: undefined }, { continuing: true, finishedOwnWork: true });
    expect(v.continuing).toBe(true);
    expect(v.resultWhileWatching).toBeUndefined();
  });
});

describe("the Concierge tab's state lines", () => {
  const bubbleOf = (v: SessionView) => v.summary;
  const working = Array.from({ length: 9 }, (_, i) => view(`w${i}`, { toolName: "Bash" }));

  test("the watcher is partly done, with its time and the watching word, and isn't cut behind nine working sessions", () => {
    const watcher = withTurnVerdict(WATCHER, { continuing: true, finishedOwnWork: true, line: "まとめ終えました" });
    expect(conciergeStatusOf(watcher)).toBe("result");
    const { lines, more } = conciergeStatusLines([...working, watcher], bubbleOf);
    expect(lines[0]).toEqual({
      sessionId: "watcher",
      name: "watcher",
      text: "まとめ終えました",
      status: "result",
      sinceMs: 9 * MIN,
      watching: true,
    });
    expect(lines).toHaveLength(MAX_STATUS_LINES);
    expect(more).toBe(4);
  });

  test("the handing turn with a verdict of false stays working, and is cut first", () => {
    const handing = withTurnVerdict({ ...WATCHER, turnAfterWatch: undefined }, { continuing: true, finishedOwnWork: true });
    expect(conciergeStatusOf(handing)).toBe("working");
    const { lines } = conciergeStatusLines([...working, handing], bubbleOf);
    expect(lines.some((l) => l.sessionId === "watcher")).toBe(false);
  });
});

describe("suggestions may ask to check its result; the advice outside the tab doesn't", () => {
  const payloadWith = (watcher: SessionView) =>
    buildConciergePayload(
      [
        { view: watcher },
        {
          view: view("child", { project: "child-job", state: "dozing", sinceMs: 8 * MIN, continuing: true }),
          parentId: "watcher",
        },
      ],
      [],
      [],
      T,
      "ja",
    );
  const RESULT = withTurnVerdict(WATCHER, { continuing: true, finishedOwnWork: true });
  const HANDING = withTurnVerdict({ ...WATCHER, turnAfterWatch: undefined }, { continuing: true, finishedOwnWork: true });
  const check = [{ session_id: "watcher", kind: "check_result", text: "まとめた結果を確認" }];

  test("the suggestion to check the watcher's result is kept", () => {
    const { suggestions, dropped } = parseConciergeSuggestions(check, payloadWith(RESULT).sessions);
    expect(suggestions).toEqual([{ sessionId: "watcher", kind: "check_result", text: "まとめた結果を確認" }]);
    expect(dropped).toEqual([]);
  });

  test("without a result while watching it is dropped as before", () => {
    const { suggestions, dropped } = parseConciergeSuggestions(check, payloadWith(HANDING).sessions);
    expect(suggestions).toEqual([]);
    expect(dropped.map((d) => d.reason)).toEqual(["working"]);
  });

  test("the advice to check it is dropped as before", () => {
    const advice = { line: "watcherの結果を確認", targetId: "watcher" };
    expect(dropReason(advice, "check_result", payloadWith(RESULT).sessions)).toBe("working");
  });

  test("result_while_watching is sent only with suggestions", async () => {
    const payload = payloadWith(RESULT);
    expect(payload.sessions[0].result_while_watching).toBe(true);
    const bodies: { sessions: { result_while_watching?: true }[] }[] = [];
    const run = async <V,>(_task: JudgeTaskDefinition, body: unknown): Promise<JudgeResult<V>> => {
      bodies.push(body as never);
      return { ok: true, verdict: { advice: "", session_id: "", action: "none", suggestions: [] } as V };
    };
    await askConcierge("anthropic", payload, run);
    await askConcierge("anthropic", payload, run, true);
    expect(bodies[0].sessions[0]).not.toHaveProperty("result_while_watching");
    expect(bodies[1].sessions[0].result_while_watching).toBe(true);
  });
});
