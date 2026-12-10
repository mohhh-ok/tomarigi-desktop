// Pins the current behavior of the machine-state and done-event rules of the session scan (lib/sessions.ts; the
// expected values are what the code does today, not a spec). Pure functions only; the liveness rules run through
// scanSessions in liveness.test.ts.
import { describe, expect, test } from "bun:test";
import type { TailEvent, TailInfo, TailKind } from "../src/lib/transcript.ts";
import type { BirdState, ChickView } from "../src/lib/session-types.ts";
import { birdStateOf, deriveSdkChickState, deriveState, escalateWithChicks, waitingOnOf } from "../src/lib/bird-state.ts";
import { deriveDoneEvent } from "../src/lib/session-events.ts";
import { chickListsOf, resolveChickDoneSignalAt } from "../src/lib/session-chicks.ts";
import { extractQuestion, formatSnippet } from "../src/lib/session-snippet.ts";

const SEC = 1_000;
const MIN = 60_000;
// The thresholds as they are today (WRITING_MS, CHICK_TEXT_DONE_MS, DOZE_MS, CHICK_ABANDONED_MS, DONE_GRACE_MS,
// CHICK_SIGNAL_EPSILON_MS). Written out here so a change to any of them shows up
const WRITING_MS = 6 * SEC;
const CHICK_TEXT_DONE_MS = 2 * MIN;
const DOZE_MS = 5 * MIN;
const CHICK_ABANDONED_MS = 10 * MIN;
const CHICK_TOOL_ABANDONED_MS = 120 * MIN;
const DONE_GRACE_MS = 30 * SEC;
const CHICK_SIGNAL_EPSILON_MS = 5 * SEC;

// A tail ending on a tool call has that tool open, as readTail gives it
const tailOf = (kind: TailKind, toolName?: string, events: TailEvent[] = []): TailInfo => ({
  kind,
  toolName,
  events,
  ...(kind === "tool_use" && { toolOpen: true as const }),
  chickSignals: new Map(),
  backgroundTaskStarts: new Map(),
  peerNames: new Map(),
});
const chick = (state: BirdState, sinceMs: number, id = "c"): ChickView => ({ id, name: id, state, sinceMs });

describe("deriveState (parent)", () => {
  const parent = (kind: TailKind, sinceMs: number, toolName?: string) =>
    deriveState(tailOf(kind, toolName), sinceMs, false);

  test("closed is dozing even right after a write", () => {
    expect(parent("closed", 0)).toBe("dozing");
  });

  test("stopped on a question tool is waiting regardless of recent writes", () => {
    for (const tool of ["AskUserQuestion", "ExitPlanMode", "request_user_input"]) {
      expect(parent("tool_use", 0, tool)).toBe("waiting");
      expect(parent("tool_use", 60 * MIN, tool)).toBe("waiting");
    }
  });

  test("a write within WRITING_MS is working", () => {
    for (const kind of ["assistant_text", "user", "tool_result", "unknown"] as const) {
      expect(parent(kind, WRITING_MS - 1)).toBe("working");
    }
  });

  test("a running tool is working however long it is idle", () => {
    expect(parent("tool_use", 3 * 60 * MIN, "Bash")).toBe("working");
  });

  test("assistant_text is done from WRITING_MS and dozing from DOZE_MS", () => {
    expect(parent("assistant_text", WRITING_MS)).toBe("done");
    expect(parent("assistant_text", DOZE_MS - 1)).toBe("done");
    expect(parent("assistant_text", DOZE_MS)).toBe("dozing");
  });

  test("user / tool_result stay working however long they wait", () => {
    expect(parent("user", 3 * 60 * MIN)).toBe("working");
    expect(parent("tool_result", 3 * 60 * MIN)).toBe("working");
  });

  test("unknown never goes through done: working, then dozing from DOZE_MS", () => {
    expect(parent("unknown", DOZE_MS - 1)).toBe("working");
    expect(parent("unknown", DOZE_MS)).toBe("dozing");
  });
});

describe("deriveState (chick)", () => {
  const chickState = (kind: TailKind, sinceMs: number, signalAt?: number, toolName?: string) =>
    deriveState(tailOf(kind, toolName), sinceMs, true, signalAt);

  test("a question tool does not make a chick waiting", () => {
    expect(chickState("tool_use", 0, undefined, "AskUserQuestion")).toBe("working");
    expect(chickState("tool_use", CHICK_TOOL_ABANDONED_MS - 1, undefined, "AskUserQuestion")).toBe("working");
  });

  test("with a completion signal it is done even right after a write, dozing from DOZE_MS", () => {
    expect(chickState("tool_use", 0, 1, "Bash")).toBe("done");
    expect(chickState("assistant_text", DOZE_MS - 1, 1)).toBe("done");
    expect(chickState("assistant_text", DOZE_MS, 1)).toBe("dozing");
  });

  test("closed beats the signal", () => {
    expect(chickState("closed", 0, 1)).toBe("dozing");
  });

  test("without a signal, assistant_text is working until CHICK_TEXT_DONE_MS", () => {
    expect(chickState("assistant_text", WRITING_MS)).toBe("working");
    expect(chickState("assistant_text", CHICK_TEXT_DONE_MS - 1)).toBe("working");
    expect(chickState("assistant_text", CHICK_TEXT_DONE_MS)).toBe("done");
    expect(chickState("assistant_text", DOZE_MS)).toBe("dozing");
  });

  test("without a signal, user / tool_result are working until CHICK_ABANDONED_MS, then abandoned (dozing)", () => {
    for (const kind of ["user", "tool_result"] as const) {
      expect(chickState(kind, CHICK_ABANDONED_MS - 1)).toBe("working");
      expect(chickState(kind, CHICK_ABANDONED_MS)).toBe("dozing");
    }
  });

  test("a chick with a tool open is not abandoned at CHICK_ABANDONED_MS, whatever its tail's kind", () => {
    // calls made in parallel: the tail is one call's result while another still runs
    const parallel: TailInfo = { ...tailOf("tool_result"), toolOpen: true };
    expect(deriveState(parallel, 60 * MIN, true)).toBe("working");
  });

  test("a chick that handed back its report is done at once, dozing from DOZE_MS", () => {
    const handedBack: TailInfo = { ...tailOf("tool_result"), handedBack: true };
    expect(deriveState(handedBack, 0, true)).toBe("done");
    expect(deriveState(handedBack, DOZE_MS, true)).toBe("dozing");
  });
});

describe("deriveSdkChickState", () => {
  const sdk = (kind: TailKind, sinceMs: number) => deriveSdkChickState(tailOf(kind, "Bash"), sinceMs);

  test("closed is dozing; a write within WRITING_MS is working", () => {
    expect(sdk("closed", 0)).toBe("dozing");
    expect(sdk("tool_result", WRITING_MS - 1)).toBe("working");
  });

  test("assistant_text / user / tool_result: working, done from CHICK_TEXT_DONE_MS, dozing from DOZE_MS", () => {
    for (const kind of ["assistant_text", "user", "tool_result"] as const) {
      expect(sdk(kind, CHICK_TEXT_DONE_MS - 1)).toBe("working");
      expect(sdk(kind, CHICK_TEXT_DONE_MS)).toBe("done");
      expect(sdk(kind, DOZE_MS)).toBe("dozing");
    }
  });

  test("unknown never goes through done", () => {
    expect(sdk("unknown", DOZE_MS - 1)).toBe("working");
    expect(sdk("unknown", DOZE_MS)).toBe("dozing");
  });
});

describe("a chick with a tool open is abandoned by one rule", () => {
  test("deriveState (chick) and deriveSdkChickState turn dozing at the same CHICK_TOOL_ABANDONED_MS", () => {
    const open = tailOf("tool_use", "Bash");
    for (const derive of [(t: TailInfo, s: number) => deriveState(t, s, true), deriveSdkChickState]) {
      expect(derive(open, CHICK_TOOL_ABANDONED_MS - 1)).toBe("working");
      expect(derive(open, CHICK_TOOL_ABANDONED_MS)).toBe("dozing");
    }
  });
});

describe("escalateWithChicks", () => {
  test("the parent takes the most urgent state of its non-dozing chicks", () => {
    expect(escalateWithChicks("dozing", [chick("working", 0)])).toBe("working");
    expect(escalateWithChicks("dozing", [chick("done", 0)])).toBe("done");
    expect(escalateWithChicks("done", [chick("working", 0), chick("waiting", 0)])).toBe("waiting");
    expect(escalateWithChicks("working", [chick("done", 0)])).toBe("working");
  });

  test("dozing chicks are ignored", () => {
    expect(escalateWithChicks("dozing", [chick("dozing", 0)])).toBe("dozing");
    expect(escalateWithChicks("dozing", [])).toBe("dozing");
  });
});

describe("chickListsOf", () => {
  test("SDK chicks raise the parent but don't hold it; completed chicks aren't listed under it", () => {
    const sub = { view: chick("working", 3 * SEC, "sub"), completed: false };
    const finished = { view: chick("done", 1 * SEC, "finished"), completed: true };
    const sdkChick = { view: chick("working", 2 * SEC, "sdk"), completed: false };
    const lists = chickListsOf([sub, finished], [sdkChick]);
    expect(lists.subagentChickViews.map((c) => c.id)).toEqual(["sub", "finished"]);
    expect(lists.chickViews.map((c) => c.id)).toEqual(["finished", "sdk", "sub"]);
    expect([...lists.completedChickIds]).toEqual(["finished"]);
    expect(lists.shownChickViews.map((c) => c.id)).toEqual(["sdk", "sub"]);
  });
});

describe("birdStateOf", () => {
  const base = { sinceMs: DOZE_MS, isSdk: false, live: undefined, cards: [], chickViews: [] };
  test("own state from the tail, waiting from Claude Code's status, displayed state raised by a running chick", () => {
    expect(birdStateOf({ ...base, tail: tailOf("assistant_text") })).toMatchObject({ tailState: "dozing", state: "dozing", displayState: "dozing" });
    expect(birdStateOf({ ...base, tail: tailOf("assistant_text"), live: { status: "waiting" } })).toMatchObject({ tailState: "dozing", state: "waiting" });
    expect(birdStateOf({ ...base, tail: tailOf("assistant_text"), chickViews: [chick("working", 0)] })).toMatchObject({ state: "dozing", displayState: "working" });
  });

  test("work the session itself started that can still wake it shows the bird working, not done or dozing", () => {
    const done = { ...base, sinceMs: 10 * SEC, tail: tailOf("assistant_text") };
    expect(birdStateOf({ ...done, wakePending: true })).toMatchObject({ state: "done", displayState: "working", heldState: "done" });
    expect(birdStateOf({ ...base, tail: tailOf("assistant_text"), wakePending: true })).toMatchObject({ state: "dozing", displayState: "working", heldState: "dozing" });
    expect(birdStateOf({ ...done, live: { status: "waiting" }, wakePending: true }).displayState).toBe("waiting");
    expect(birdStateOf({ ...done, wakePending: false })).toMatchObject({ displayState: "done", heldState: undefined });
    // A running chick's working holds nothing: only the wake's does
    expect(birdStateOf({ ...done, chickViews: [chick("working", 0)], wakePending: true }).heldState).toBeUndefined();
  });

  test("an SDK session is read by deriveSdkChickState and never waits", () => {
    const sdkTail = tailOf("tool_result");
    expect(birdStateOf({ ...base, tail: sdkTail, isSdk: true, live: { status: "waiting" } })).toMatchObject({ state: "dozing", wait: undefined });
    expect(birdStateOf({ ...base, tail: sdkTail }).state).toBe("working");
  });
});

describe("resolveChickDoneSignalAt", () => {
  const signals = new Map([
    ["task-a", 1_000],
    ["toolu_b", 2_000],
  ]);

  test("looks up the task-id and the toolUseId, and takes the newer", () => {
    expect(resolveChickDoneSignalAt(signals, "task-a", undefined, 500)).toBe(1_000);
    expect(resolveChickDoneSignalAt(signals, "task-x", "toolu_b", 500)).toBe(2_000);
    expect(resolveChickDoneSignalAt(signals, "task-a", "toolu_b", 500)).toBe(2_000);
    expect(resolveChickDoneSignalAt(signals, "task-x", "toolu_x", 500)).toBeUndefined();
  });

  test("a chick that wrote more than CHICK_SIGNAL_EPSILON_MS after the signal has resumed", () => {
    expect(resolveChickDoneSignalAt(signals, "task-a", undefined, 1_000 + CHICK_SIGNAL_EPSILON_MS)).toBe(1_000);
    expect(resolveChickDoneSignalAt(signals, "task-a", undefined, 1_000 + CHICK_SIGNAL_EPSILON_MS + 1)).toBeUndefined();
  });

  test("an unknown last conversation time keeps the signal", () => {
    expect(resolveChickDoneSignalAt(signals, "task-a", undefined, undefined)).toBe(1_000);
  });
});

describe("deriveDoneEvent", () => {
  const now = 10_000_000;
  const t = now - 60 * SEC; // the parent's turn end
  type Task = { startedAt: number; endedAt?: number };
  const done = (opts: { chicks?: ChickView[]; tasks?: Task[]; parentAdvanced?: boolean }) =>
    deriveDoneEvent(
      "sid",
      "proj",
      t,
      opts.chicks ?? [],
      new Map((opts.tasks ?? []).map((task, i) => [`task-${i}`, task])),
      "snip",
      now,
      opts.parentAdvanced ?? false,
      "reply",
    );

  test("no chicks and no tasks fires right away with the turn end as at", () => {
    expect(done({})).toEqual({
      key: `sid:${t}:done`,
      sessionId: "sid",
      project: "proj",
      snippet: "snip",
      type: "done",
      at: t,
      assistantText: "reply",
    });
  });

  test("chicks that had all stopped by the turn end don't hold it back", () => {
    expect(done({ chicks: [chick("done", now - t + 1)] })?.firedAt).toBeUndefined();
    expect(done({ chicks: [chick("done", now - t + 1)] })?.muted).toBeUndefined();
  });

  test("a running chick suppresses it until it is abandoned (deriveState makes it dozing)", () => {
    expect(done({ chicks: [chick("working", 0)] })).toBeNull();
    expect(done({ chicks: [chick("waiting", CHICK_ABANDONED_MS - 1)] })).toBeNull();
    // abandoned, and its last write was before the turn end: the normal path
    const abandoned = done({ chicks: [chick("dozing", CHICK_ABANDONED_MS)] });
    expect(abandoned?.type).toBe("done");
    expect(abandoned?.firedAt).toBeUndefined();
  });

  test("a chick that stopped after the turn end: muted once the parent moved on", () => {
    const released = done({ chicks: [chick("done", 10 * SEC)], parentAdvanced: true });
    expect(released?.muted).toBe(true);
    expect(released?.at).toBe(t);
  });

  test("a chick that stopped after the turn end: waits DONE_GRACE_MS, then fires with firedAt", () => {
    expect(done({ chicks: [chick("done", DONE_GRACE_MS - 1)] })).toBeNull();
    const fired = done({ chicks: [chick("done", DONE_GRACE_MS)] });
    expect(fired?.firedAt).toBe(now);
    expect(fired?.at).toBe(t);
    expect(fired?.muted).toBeUndefined();
  });

  test("a background task started before the turn end and not finished suppresses it", () => {
    expect(done({ tasks: [{ startedAt: t - SEC }] })).toBeNull();
    expect(done({ tasks: [{ startedAt: t }] })).toBeNull();
  });

  test("an unfinished task holds it back however long it has run (no fixed 30 minutes)", () => {
    expect(done({ tasks: [{ startedAt: now - 3 * 60 * MIN }] })).toBeNull();
  });

  test("a task started after the turn end is ignored", () => {
    expect(done({ tasks: [{ startedAt: t + 1 }] })?.firedAt).toBeUndefined();
  });

  test("a task that ended after the turn end: muted, grace, then timeout fire", () => {
    expect(done({ tasks: [{ startedAt: t - SEC, endedAt: now - SEC }], parentAdvanced: true })?.muted).toBe(true);
    expect(done({ tasks: [{ startedAt: t - SEC, endedAt: now - DONE_GRACE_MS + 1 }] })).toBeNull();
    expect(done({ tasks: [{ startedAt: t - SEC, endedAt: now - DONE_GRACE_MS }] })?.firedAt).toBe(now);
  });

  test("a task that ended before the turn end doesn't hold it back", () => {
    expect(done({ tasks: [{ startedAt: t - 2 * SEC, endedAt: t - SEC }] })?.firedAt).toBeUndefined();
  });

  test("a running chick suppresses even when a finished task would release", () => {
    expect(done({ chicks: [chick("working", 0)], tasks: [{ startedAt: t - SEC, endedAt: now - MIN }] })).toBeNull();
  });
});

describe("formatSnippet", () => {
  test("normalizes whitespace and strips leading image marks", () => {
    expect(formatSnippet("  push\n\n it  ")).toBe("push it");
    expect(formatSnippet("[Image #1] [Image #2] look")).toBe("look");
  });

  test("rejects machine text", () => {
    expect(formatSnippet("<command-name>/clear</command-name>")).toBeUndefined();
    expect(formatSnippet("[SYSTEM notice]")).toBeUndefined();
    expect(formatSnippet("[Request interrupted by user]")).toBeUndefined();
    expect(formatSnippet("   ")).toBeUndefined();
    expect(formatSnippet("[Image #1]")).toBeUndefined();
  });

  test("cuts at 24 half-width units, full-width counting as 2", () => {
    expect(formatSnippet("a".repeat(24))).toBe("a".repeat(24));
    expect(formatSnippet("a".repeat(25))).toBe(`${"a".repeat(24)}…`);
    expect(formatSnippet("あ".repeat(12))).toBe("あ".repeat(12));
    expect(formatSnippet("あ".repeat(13))).toBe(`${"あ".repeat(12)}…`);
    expect(formatSnippet("ｱ".repeat(24))).toBe("ｱ".repeat(24));
  });
});

describe("extractQuestion", () => {
  test("takes the first questions[].question", () => {
    expect(extractQuestion(JSON.stringify({ questions: [{ question: "Which one?\nA or B" }, { question: "x" }] }))).toBe(
      "Which one? A or B",
    );
  });

  test("uses what is there when cut off mid-string", () => {
    expect(extractQuestion('{"questions":[{"question":"Cut here \\')).toBe("Cut here");
  });

  test("no question text gives undefined", () => {
    expect(extractQuestion(undefined)).toBeUndefined();
    expect(extractQuestion(JSON.stringify({ plan: "p" }))).toBeUndefined();
    expect(extractQuestion(JSON.stringify({ questions: [{ question: "  " }] }))).toBeUndefined();
  });
});

describe("waitingOnOf", () => {
  // What a waiting session waits on, for the concierge (docs/design/concierge.md "Concierge"). Claude Code writes a question
  // tool's tool_use only after it is answered, so while it is open only sessions/<pid>.json's waitingFor tells
  test("a question tool already in the transcript is a question", () => {
    expect(waitingOnOf(true, undefined)).toBe("question");
    expect(waitingOnOf(true, "permission prompt")).toBe("question");
  });
  test("waitingFor: input needed is a question; permission, sandbox, and worker requests are permissions", () => {
    expect(waitingOnOf(false, "input needed")).toBe("question");
    expect(waitingOnOf(false, "permission prompt")).toBe("permission");
    expect(waitingOnOf(false, "sandbox request")).toBe("permission");
    expect(waitingOnOf(false, "worker request")).toBe("permission");
  });
  test("other or missing values say nothing", () => {
    expect(waitingOnOf(false, "dialog open")).toBeUndefined();
    expect(waitingOnOf(false, "goal proposal")).toBeUndefined();
    expect(waitingOnOf(false, undefined)).toBeUndefined();
  });
});
