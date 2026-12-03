// A session watching another with a result to read (docs/design/concierge.md "Concierge", Order): tokyoaic watched its
// measuring child noise-suppress (status shell) while it finished deleting a passphrase, and was hidden in 「ほか 4 件」 as working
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
import { turnAfterWatch } from "../src/lib/watching.ts";

const SEC = 1000;
const MIN = 60 * SEC;
const T = 1_000 * MIN;

const names: Record<string, string> = { "tokyoaic-noise-suppress": "N", "tokyoaic-stg-deploy": "D" };
const sessionOf = (trace: string) => names[trace];
const turn = (startAt: number, sentTo: string[] = []): TurnSends => ({ startAt, sentTo: new Set(sentTo), messages: [] });

// noise-suppress started at 14:30; the parent handed it work then, and its last turn began at 15:46:24 on its own
// background command's notification and sent nothing
const CHILD = { sessionId: "N", startedAt: T - 76 * MIN };
const HANDED = turn(T - 77 * MIN, ["tokyoaic-noise-suppress"]);
const LAST = turn(T - 12 * SEC);

describe("turnAfterWatch: the reply's turn ended after the watching began", () => {
  test("tokyoaic: the reply's turn started after the child, on a notification, and sent nothing", () => {
    expect(turnAfterWatch(T, [HANDED, LAST], [CHILD], sessionOf)).toBe(true);
  });

  test("the turn that handed the work (sent it to the watched session) isn't", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, ["tokyoaic-noise-suppress"])], [CHILD], sessionOf)).toBe(false);
  });

  test("the turn during which the watched session started isn't", () => {
    expect(turnAfterWatch(T, [HANDED, LAST], [{ sessionId: "N", startedAt: T - 5 * SEC }], sessionOf)).toBe(false);
  });

  test("a watched session whose start isn't known counts as started during the turn", () => {
    expect(turnAfterWatch(T, [LAST], [{ sessionId: "N" }], sessionOf)).toBe(false);
  });

  test("a send whose name doesn't resolve counts as a send to a watched session", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, ["someone"])], [CHILD], sessionOf)).toBe(false);
  });

  test("a send to a session it doesn't watch doesn't count", () => {
    expect(turnAfterWatch(T, [HANDED, turn(T - 12 * SEC, ["tokyoaic-stg-deploy"])], [CHILD], sessionOf)).toBe(true);
  });

  test("no ledger, a reply before any turn, or a turn whose start wasn't read: not known, so it isn't", () => {
    expect(turnAfterWatch(T, undefined, [CHILD], sessionOf)).toBe(false);
    expect(turnAfterWatch(T - 80 * MIN, [HANDED, LAST], [CHILD], sessionOf)).toBe(false);
    expect(turnAfterWatch(T, [turn(-Infinity)], [CHILD], sessionOf)).toBe(false);
    expect(turnAfterWatch(undefined, [LAST], [CHILD], sessionOf)).toBe(false);
  });

  test("watching nobody: it isn't", () => {
    expect(turnAfterWatch(T, [LAST], [], sessionOf)).toBe(false);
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

// tokyoaic as the scan sees it: dozing, watching its child that runs (1), its reply's turn after the watching began
const TOKYOAIC = view("tokyoaic", {
  state: "dozing",
  sinceMs: 9 * MIN,
  watching: 1,
  turnAfterWatch: true,
  reply: { at: T - 9 * MIN, text: "会話の記録から、staging の Basic 認証の合言葉を消し終えました。" },
});

describe("withTurnVerdict: a result while watching", () => {
  test("the reply's verdict says the work doesn't go on: a result to read, still continuing from watching", () => {
    const v = withTurnVerdict(TOKYOAIC, { continuing: false });
    expect(v.continuing).toBe(true);
    expect(v.resultWhileWatching).toBe(true);
  });

  test("the verdict says it goes on, or there is none: no result", () => {
    expect(withTurnVerdict(TOKYOAIC, { continuing: true }).resultWhileWatching).toBeUndefined();
    expect(withTurnVerdict(TOKYOAIC, undefined).resultWhileWatching).toBeUndefined();
  });

  test("the turn that handed the work, whose reply only says the child still works (verdict false): no result", () => {
    const v = withTurnVerdict({ ...TOKYOAIC, turnAfterWatch: undefined }, { continuing: false });
    expect(v.continuing).toBe(true);
    expect(v.resultWhileWatching).toBeUndefined();
  });
});

describe("the Concierge tab's state lines", () => {
  const bubbleOf = (v: SessionView) => v.summary;
  const working = Array.from({ length: 9 }, (_, i) => view(`w${i}`, { toolName: "Bash" }));

  test("tokyoaic is done, with its time and the watching word, and isn't cut behind nine working sessions", () => {
    const tokyoaic = withTurnVerdict(TOKYOAIC, { continuing: false, line: "合言葉を消し終えました" });
    expect(conciergeStatusOf(tokyoaic)).toBe("done");
    const { lines, more } = conciergeStatusLines([...working, tokyoaic], bubbleOf);
    expect(lines[0]).toEqual({
      sessionId: "tokyoaic",
      name: "tokyoaic",
      text: "合言葉を消し終えました",
      status: "done",
      sinceMs: 9 * MIN,
      watching: true,
    });
    expect(lines).toHaveLength(MAX_STATUS_LINES);
    expect(more).toBe(4);
  });

  test("the handing turn with a verdict of false stays working, and is cut first", () => {
    const handing = withTurnVerdict({ ...TOKYOAIC, turnAfterWatch: undefined }, { continuing: false });
    expect(conciergeStatusOf(handing)).toBe("working");
    const { lines } = conciergeStatusLines([...working, handing], bubbleOf);
    expect(lines.some((l) => l.sessionId === "tokyoaic")).toBe(false);
  });
});

describe("suggestions may ask to check its result; the advice outside the tab doesn't", () => {
  const payloadWith = (tokyoaic: SessionView) =>
    buildConciergePayload(
      [
        { view: tokyoaic },
        {
          view: view("noise", { project: "noise-suppress", state: "dozing", sinceMs: 8 * MIN, continuing: true }),
          parentId: "tokyoaic",
        },
      ],
      [],
      [],
      T,
      "ja",
    );
  const RESULT = withTurnVerdict(TOKYOAIC, { continuing: false });
  const HANDING = withTurnVerdict({ ...TOKYOAIC, turnAfterWatch: undefined }, { continuing: false });
  const check = [{ session_id: "tokyoaic", kind: "check_result", text: "合言葉を消した結果を確認" }];

  test("the suggestion to check tokyoaic's result is kept", () => {
    const { suggestions, dropped } = parseConciergeSuggestions(check, payloadWith(RESULT).sessions);
    expect(suggestions).toEqual([{ sessionId: "tokyoaic", kind: "check_result", text: "合言葉を消した結果を確認" }]);
    expect(dropped).toEqual([]);
  });

  test("without a result while watching it is dropped as before", () => {
    const { suggestions, dropped } = parseConciergeSuggestions(check, payloadWith(HANDING).sessions);
    expect(suggestions).toEqual([]);
    expect(dropped.map((d) => d.reason)).toEqual(["working"]);
  });

  test("the advice to check it is dropped as before", () => {
    const advice = { line: "tokyoaicの結果を確認", targetId: "tokyoaic" };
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
