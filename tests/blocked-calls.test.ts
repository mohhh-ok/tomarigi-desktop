// A call auto mode blocked that Claude Code asks about under the ended turn ("Run anyway?") makes the session wait on the
// user (docs/design/waiting-question-mark.md "A call that auto mode blocked"). Claude Code's status stays idle while it
// asks. Which calls are asked about is read in src-tauri
// (blocked_calls.rs, with its own tests)
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import en from "../src/lib/en-messages.json";
import { initI18n } from "../src/lib/i18n.ts";
import { birdStateOf, replyWaitOf } from "../src/lib/bird-state.ts";
import { blockedCallAsked } from "../src/lib/blocked-calls.ts";
import { deriveSessionEvents } from "../src/lib/session-events.ts";
import { readTail, type TailEvent, type TailInfo } from "../src/lib/transcript.ts";
import type { SessionEvent, SessionView } from "../src/lib/session-types.ts";
import { fileOf } from "./helpers/native-file.ts";
import { waitsOnDeveloper } from "../src/lib/turn-verdict.ts";

const DELETE = "Delete the old build folder";
const at = (s: number) => new Date(Date.parse("2026-01-01T00:00:00.000Z") + s * 1000).toISOString();
const ms = (s: number) => Date.parse(at(s));
const blocked = { label: DELETE };
const wait = { source: "blocked_call", waitingOn: "blocked_call", question: DELETE } as const;

const events: TailEvent[] = [
  { at: ms(0), kind: "tool_use", toolName: "Bash" },
  { at: ms(1), kind: "tool_result" },
  { at: ms(2), kind: "assistant_text", text: "What's left is to delete it." },
];
const tail = { kind: "assistant_text", events, turnEnded: true, chickSignals: new Map(), backgroundTaskStarts: new Map(), peerNames: new Map() } as TailInfo;

describe("which blocked call is asked about", () => {
  const calls = { pending: [{ key: "a", label: "first", at: at(0) }, { key: "b", label: "second", at: at(60) }] };
  test.each<[string, typeof calls | undefined, number | undefined, string | undefined]>([
    ["the oldest", calls, undefined, "first"],
    ["one from before the process started went with the old process", calls, ms(30), "second"],
    ["all of them from before", calls, ms(90), undefined],
    ["none", { pending: [] }, undefined, undefined],
    ["nothing read yet", undefined, undefined, undefined],
  ])("%s", (_, c, startedAt, want) => expect(blockedCallAsked(c, startedAt)?.label).toBe(want));
});

describe("the session waits on it", () => {
  const base = { tail, sinceMs: 60_000, isSdk: false, live: { status: "idle" }, cards: [], chickViews: [] };

  test("done without it, waiting with it, also while its own background work runs", () => {
    expect(birdStateOf(base).displayState).toBe("done");
    expect(birdStateOf({ ...base, blockedCall: blocked })).toMatchObject({ wait, displayState: "waiting" });
    expect(birdStateOf({ ...base, blockedCall: blocked, live: { status: "shell" }, wakePending: true }).displayState).toBe("waiting");
  });

  test("not while a turn runs", () => {
    expect(replyWaitOf(events, "working", { status: "busy" }, [], blocked)).toBeUndefined();
  });

  test("after what the pane shows now, before what a parent could answer", () => {
    expect(replyWaitOf(events, "done", { status: "waiting", waitingFor: "permission prompt" }, [], blocked)?.source).toBe("claude");
    const asked: TailEvent[] = [{ at: ms(0), kind: "tool_use", toolName: "mcp__ccd_turn__wrap_up", ask: { question: "Go?" } }];
    expect(replyWaitOf(asked, "waiting", undefined, [], blocked)).toEqual(wait);
  });

  test("a parent that takes the session over can't answer it", () => {
    expect(waitsOnDeveloper({ state: "waiting", parentTakesOver: true })).toBe(true);
  });
});

describe("its event, read from the transcript", () => {
  const prompt = (s: number, turnOrigin = "human") => ({ type: "user", timestamp: at(s), turnOrigin, message: { content: "clean up" } });
  const call = (s: number) => ({ type: "assistant", timestamp: at(s), message: { content: [{ type: "tool_use", id: `t${s}`, name: "Bash", input: { command: "rm -r build" } }] } });
  const result = (s: number, denial: object = {}) => ({ type: "user", timestamp: at(s), ...denial, message: { content: [{ type: "tool_result", tool_use_id: `t${s - 1}`, content: "x" }] } });
  const reply = (s: number) => ({ type: "assistant", timestamp: at(s), message: { content: [{ type: "text", text: "What's left is to delete it." }] } });
  const end = (s: number) => ({ type: "system", subtype: "turn_duration", timestamp: at(s) });
  const denied = { toolDenialKind: "automode-blocked" };
  const askedLater = { ...denied, toolDenialAskedLater: true };
  const inResponse = (id: string, line: ReturnType<typeof call>) => ({ ...line, message: { id, ...line.message } });
  const resultOf = (callAt: number, s: number, denial: object = {}) => ({ ...result(callAt + 1, denial), timestamp: at(s) });
  const [first, second] = [inResponse("m1", call(1)), inResponse("m1", call(2))];
  const blockedTurn = [prompt(0), call(1), result(2, askedLater), reply(3), end(4)];

  test.each<[string, object[], SessionEvent["type"][]]>([
    ["the closing text of the turn is a needs reply, not a done", blockedTurn, ["started", "waiting"]],
    ["a block Claude Code doesn't ask about is a done", [prompt(0), call(1), result(2, denied), reply(3), end(4)], ["started", "done"]],
    ["not the turn's last call: a done", [prompt(0), call(1), result(2, askedLater), reply(3), call(4), result(5), reply(6), end(7)], ["started", "done"]],
    ["blocked beside a parallel call that ran: a needs reply", [prompt(0), first, second, resultOf(1, 3, askedLater), resultOf(2, 4), reply(5), end(6)], ["started", "waiting"]],
    ["its result before the parallel call's line: a needs reply", [prompt(0), first, resultOf(1, 2, askedLater), second, resultOf(2, 4), reply(5), end(6)], ["started", "waiting"]],
    ["parallel calls, then another response's call: a done", [prompt(0), first, second, resultOf(1, 3, askedLater), resultOf(2, 4), inResponse("m2", call(5)), result(6), reply(7), end(8)], ["started", "done"]],
    ["the text may not be the turn's last yet: nothing so far", blockedTurn.slice(0, -1), ["started"]],
    ["a later turn the user didn't start is a done", [...blockedTurn, prompt(10, "peer"), reply(11), end(12)], ["started", "waiting", "started", "done"]],
  ])("%s", async (_, lines, want) => {
    const read = await readTail(fileOf(lines));
    expect(deriveSessionEvents(read, "s", "app", [], new Map(), undefined, ms(600)).map((e) => e.type)).toEqual(want);
  });
});

describe("what the user and the concierge are told", () => {
  const view: SessionView = { id: "r/s/x", project: "app", slug: "s", state: "waiting", sinceMs: 1000, waitingOn: "blocked_call", question: DELETE };
  let bubbleText: (s: SessionView) => string | undefined;
  const g = globalThis as Record<string, unknown>;
  const saved = { fetch: g.fetch, document: g.document, navigator: g.navigator };
  // An empty dictionary again at the end, so the other files still render t() empty
  const load = async (dict: object) => {
    g.fetch = async () => ({ ok: true, json: async () => dict });
    await initI18n();
  };
  afterAll(async () => {
    await load({});
    g.fetch = saved.fetch;
    g.document = saved.document;
    Object.defineProperty(globalThis, "navigator", { value: saved.navigator, configurable: true, writable: true });
  });
  beforeAll(async () => {
    g.document = { documentElement: {} };
    Object.defineProperty(globalThis, "navigator", { value: { language: "en" }, configurable: true, writable: true });
    await load(en);
    ({ bubbleText } = await import("../src/perch/bubble.tsx"));
  });

  test("the bubble asks whether to allow it and says what it does", () => {
    expect(bubbleText(view)).toBe(`Allow the action auto mode blocked? ${DELETE}`);
  });

  test("the concierge gets it as a permission", async () => {
    const { buildConciergePayload } = await import("../src/lib/concierge.ts");
    const [s] = buildConciergePayload([{ view, agent: "claude", line: bubbleText(view) }], [], [], Date.now(), "en").sessions;
    expect(s).toMatchObject({ needs_reply: true, needs_reply_source: "machine", waiting_on: "permission", question: DELETE, line: `Allow the action auto mode blocked? ${DELETE}` });
  });
});
