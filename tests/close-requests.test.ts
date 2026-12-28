// Close requests (docs/design/close-requests.md "The steps the page takes", "The lines")
import { describe, expect, test } from "bun:test";
import {
  closeRequestLines,
  closeRequestStep,
  paneCandidate,
  cutReason,
  missingRemoves,
  type MissingTrack,
  NO_ANSWER_QUIET_MS,
  NO_WAKE_MS,
  sharedLimit,
  type CloseRequest,
} from "../src/lib/close-requests.ts";
import { readCodexTail } from "../src/lib/codex-transcript.ts";
import { turnMessageCache } from "../src/lib/session-store.ts";
import { feedTurnMessages } from "../src/lib/session-tail.ts";
import { readTail } from "../src/lib/transcript.ts";
import { latestTurnStart, rememberTurnSends } from "../src/lib/turn-sends.ts";
import type { SessionView } from "../src/lib/session-types.ts";
import { sessionsForReports, startedAgainAt } from "../src/lib/sessions-for-reports.ts";
import { fileOf } from "./helpers/native-file.ts";
import cases from "./fixtures/close-request-lines.json";

const claudeId = "11111111-2222-3333-4444-555555555555";
const codexParent = "01a23a6c-a596-7b30-920b-26e3a0807b58";
const codexChild = "01a23a6c-a596-7b30-920b-26e3a0807b59";

const claudeView = (patch: Partial<SessionView> = {}): SessionView => ({
  id: `root/-w-app/${claudeId}.jsonl`,
  project: "app",
  slug: "s",
  state: "working",
  sinceMs: 0,
  ...patch,
});
const codexView = (patch: Partial<SessionView> = {}): SessionView => ({
  id: `root/codex/2026/12/03/rollout-2026-12-03T14-42-08-${codexParent}.jsonl`,
  project: "tool",
  slug: "codex:/w/tool",
  state: "working",
  sinceMs: 0,
  ...patch,
});

const T = 1_000_000;
const request = (patch: Partial<CloseRequest> = {}): CloseRequest => ({
  v: 1,
  agent: "claude",
  sessionId: claudeId,
  decider: claudeId,
  reportId: "r",
  cwd: "/w/app",
  requestedAt: T,
  state: "checking",
  ...patch,
});
const noParent = () => undefined;
const sessionsOf = (views: SessionView[]) => sessionsForReports(views, []);
// The bird as a poll at `now` sees it, its last write at `wroteAt`
const at = (now: number, wroteAt: number, state: SessionView["state"], view = claudeView) =>
  sessionsOf([view({ state, sinceMs: now - wroteAt })]);

describe("checking, Claude Code", () => {
  test("idle at the press: stays checking until it writes after the press", () => {
    const r = request();
    expect(closeRequestStep(r, at(T + 2_000, T - 60_000, "done"), T + 2_000, noParent).kind).toBe("none");
    expect(closeRequestStep(r, at(T + 30_000, T - 60_000, "done"), T + 30_000, noParent).kind).toBe("none");
  });
  test("woke, wrote, ended its turn without answering: no answer once quiet 10 s", () => {
    const r = request();
    const ended = T + 5_000;
    expect(closeRequestStep(r, at(ended + 3_000, ended, "done"), ended + 3_000, noParent).kind).toBe("none");
    expect(closeRequestStep(r, at(ended + NO_ANSWER_QUIET_MS, ended, "done"), ended + NO_ANSWER_QUIET_MS, noParent).kind).toBe(
      "no-answer",
    );
  });
  test("working at the press, a turn end then the next turn within 10 s: still checking", () => {
    const r = request();
    expect(closeRequestStep(r, at(T + 4_000, T + 1_000, "done"), T + 4_000, noParent).kind).toBe("none");
    expect(closeRequestStep(r, at(T + 7_000, T + 6_000, "working"), T + 7_000, noParent).kind).toBe("none");
  });
  test("never reached: no answer after NO_WAKE_MS", () => {
    const r = request();
    expect(closeRequestStep(r, at(T + NO_WAKE_MS, T - 1, "done"), T + NO_WAKE_MS, noParent).kind).toBe("no-answer");
  });
  test("the bird gone: missing", () => {
    expect(closeRequestStep(request(), [], T + 1, noParent).kind).toBe("missing");
  });
});

describe("the bird gone", () => {
  test("a bird seen then missing from two polls: removed; renders without a new poll don't count", () => {
    const track: MissingTrack = new Map();
    const r = request();
    expect(missingRemoves(track, r, "none", true, false)).toBe(false);
    expect(missingRemoves(track, r, "missing", true, false)).toBe(false);
    for (let i = 0; i < 5; i++) expect(missingRemoves(track, r, "missing", false, false)).toBe(false);
    expect(missingRemoves(track, r, "missing", true, false)).toBe(true);
  });
  test("back before the second poll: counted from zero again", () => {
    const track: MissingTrack = new Map();
    const r = request();
    missingRemoves(track, r, "none", true, false);
    missingRemoves(track, r, "missing", true, false);
    missingRemoves(track, r, "none", true, false);
    expect(missingRemoves(track, r, "missing", true, false)).toBe(false);
  });
  test("never placed (a session not watched, a Codex child before its parent): never removed", () => {
    const track: MissingTrack = new Map();
    const r = request();
    for (let i = 0; i < 10; i++) expect(missingRemoves(track, r, "missing", true, false)).toBe(false);
  });
  test("never seen, but its transcript is watched (closed before the press, or a Codex thread with no TUI): removed after two polls", () => {
    const track: MissingTrack = new Map();
    const r = request();
    expect(missingRemoves(track, r, "missing", true, true)).toBe(false);
    for (let i = 0; i < 3; i++) expect(missingRemoves(track, r, "missing", false, true)).toBe(false);
    expect(missingRemoves(track, r, "missing", true, true)).toBe(true);
  });
  test("watched, but back before the second poll: kept", () => {
    const track: MissingTrack = new Map();
    const r = request();
    missingRemoves(track, r, "missing", true, true);
    missingRemoves(track, r, "none", true, true);
    expect(missingRemoves(track, r, "missing", true, true)).toBe(false);
  });
  test("a new decider starts unseen", () => {
    const track: MissingTrack = new Map();
    missingRemoves(track, request({ agent: "codex", sessionId: codexChild, decider: codexChild }), "none", true, false);
    const moved = request({ agent: "codex", sessionId: codexChild, decider: codexParent });
    for (let i = 0; i < 3; i++) expect(missingRemoves(track, moved, "missing", true, false)).toBe(false);
  });
});

describe("checking, Codex", () => {
  const r = request({ agent: "codex", sessionId: codexParent, decider: codexParent });
  test("working throughout its turn, however quiet", () => {
    expect(closeRequestStep(r, at(T + 60_000, T + 1_000, "working", codexView), T + 60_000, noParent).kind).toBe("none");
  });
  test("task_complete without an answer: no answer after 10 s", () => {
    const end = T + 20_000;
    expect(closeRequestStep(r, at(end + NO_ANSWER_QUIET_MS, end, "done", codexView), end + NO_ANSWER_QUIET_MS, noParent).kind).toBe(
      "no-answer",
    );
  });
  test("a child's report is decided by its parent", () => {
    const child = request({ agent: "codex", sessionId: codexChild, decider: codexChild });
    const parentOf = (t: string) => (t === codexChild ? codexParent : undefined);
    expect(closeRequestStep(child, sessionsOf([codexView()]), T, parentOf)).toEqual({ kind: "set-decider", decider: codexParent });
    const set = { ...child, decider: codexParent };
    expect(closeRequestStep(set, sessionsOf([codexView()]), T, parentOf).kind).toBe("none");
  });
});

describe("after the answer", () => {
  const answered = request({ state: "closable", answeredAt: T + 5_000 });
  test("answered within a turn: kept while working, idle once it stops", () => {
    expect(closeRequestStep(answered, at(T + 6_000, T + 6_000, "working"), T + 6_000, noParent).kind).toBe("none");
    expect(closeRequestStep(answered, at(T + 9_000, T + 7_000, "done"), T + 9_000, noParent).kind).toBe("idle");
  });
  test("a new prompt before the first idle poll, even before delivery of the answer", () => {
    for (const state of ["working", "done"] as const) {
      const view = claudeView({ state, transcript: { path: "", size: 1, modified: T, saidAt: T + 6000, inputAt: T + 4000 } });
      expect(closeRequestStep({ ...answered, sentAt: T + 3000 }, sessionsOf([view]), T + 7000, noParent).kind).toBe("remove");
    }
  });
  test("Codex writing a changed AGENTS.md into the conversation isn't a new prompt; the user's message is", async () => {
    const message = (at: number, text: string) => ({
      timestamp: new Date(at).toISOString(),
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text }] },
    });
    const agentsMd = "# AGENTS.md instructions\n\n<INSTRUCTIONS>\nThese replace all previously provided instructions.\n</INSTRUCTIONS>";
    const read = async (id: string, ...lines: object[]) => {
      feedTurnMessages(id, (await readCodexTail(fileOf(lines))).events);
      const transcript = { path: "", size: 1, modified: T, saidAt: T + 2_000, inputAt: turnMessageCache.get(id)?.inputAt };
      return closeRequestStep(
        request({ agent: "codex", sessionId: codexParent, decider: codexParent, state: "closable", sentAt: T + 3_000, answeredAt: T + 3_000 }),
        sessionsOf([codexView({ state: "done", transcript })]),
        T + 9_000,
        noParent,
      ).kind;
    };
    expect(await read("agents-md", message(T, "Fix the build"), message(T + 5_000, agentsMd))).toBe("idle");
    expect(await read("typed", message(T, "Fix the build"), message(T + 5_000, "One more thing"))).toBe("remove");
  });
  // Seen by no poll while it worked: the first poll after the answer finds it stopped again
  test.each([
    ["another session's message", { isMeta: true, turnOrigin: "peer", origin: { kind: "peer", name: "other" } }],
    ["a finished background task", { turnOrigin: "task_notification", origin: { kind: "task-notification" } }],
    ["a scheduled wake", { turnOrigin: "scheduled" }],
  ])("woken by %s, worked and stopped again between two polls", async (name, wake) => {
    const line = (at: number, type: string, extra: object, text: string) => ({
      type,
      timestamp: new Date(at).toISOString(),
      message: { role: type, content: [{ type: "text", text }] },
      ...extra,
    });
    const typed = line(T, "user", { turnOrigin: "human", origin: { kind: "human" } }, "Fix the build");
    const word = line(T + 2_000, "assistant", {}, "Done.");
    const woken = [line(T + 5_000, "user", wake, "news"), line(T + 6_000, "assistant", {}, "Handled.")];
    const seen = async (id: string, lines: object[]) => {
      const tail = await readTail(fileOf(lines));
      feedTurnMessages(id, tail.events);
      const ledgers = new Map();
      rememberTurnSends(ledgers, id, tail.turnSends!);
      const transcript = { path: "", size: 1, modified: T, saidAt: T + 6_000, inputAt: turnMessageCache.get(id)?.inputAt, turnAt: latestTurnStart(ledgers.get(id)) };
      const view = claudeView({ state: "done", transcript });
      return [startedAgainAt(view), closeRequestStep({ ...answered, sentAt: T + 3_000 }, sessionsOf([view]), T + 9_000, noParent).kind];
    };
    expect(await seen(`${name} before`, [typed, word])).toEqual([T, "idle"]);
    expect(await seen(name, [typed, word, ...woken])).toEqual([T + 5_000, "remove"]);
  });
  test("a wake that finished between polls, but not a delayed render of an old write", () => {
    const idle = { ...answered, idleAt: T + 9000 };
    for (const delta of [8000, 10000]) {
      const view = claudeView({ state: "done", transcript: { path: "", size: 1, modified: T, saidAt: T + delta } });
      expect(closeRequestStep(idle, sessionsOf([view]), T + 12000, noParent).kind).toBe(delta > 9000 ? "remove" : "none");
    }
  });
  test("only one stopped decider with a current positive answer can be closed", () => {
    const r = { ...answered, idleAt: T + 9000 };
    const view = claudeView({ state: "done", transcript: { path: "s", size: 1, modified: T, saidAt: T + 6000 } });
    expect(paneCandidate(r, sessionsOf([view]))?.id).toBe(view.id);
    expect(paneCandidate(r, sessionsOf([view, view]))).toBeUndefined();
    expect(paneCandidate(r, [])).toBeUndefined();
    expect(paneCandidate(r, sessionsOf([{ ...view, state: "working" }]))).toBeUndefined();
    expect(paneCandidate(r, sessionsOf([{ ...view, state: "waiting" }]))).toBeUndefined();
    expect(paneCandidate(answered, sessionsOf([view]))).toBeUndefined();
    expect(paneCandidate({ ...r, state: "not-yet" }, sessionsOf([view]))).toBeUndefined();
  });
  test("working again after it was idle: removed", () => {
    const idle = { ...answered, idleAt: T + 9_000 };
    expect(closeRequestStep(idle, at(T + 12_000, T + 11_000, "working"), T + 12_000, noParent).kind).toBe("remove");
  });
  test("raised to working without a write (work it started may wake it): kept", () => {
    const idle = { ...answered, idleAt: T + 9_000 };
    expect(closeRequestStep(idle, at(T + 12_000, T + 7_000, "working"), T + 12_000, noParent).kind).toBe("none");
  });
});

describe("the lines", () => {
  test("named by the bird, or the folder without one; the reason cut", () => {
    const long = "あ".repeat(100);
    const lines = closeRequestLines(
      [
        request({ requestedAt: 1, state: "not-yet", reason: long, answeredAt: 5 }),
        request({ sessionId: "other", decider: "other", cwd: "/w/elsewhere", requestedAt: 2 }),
      ],
      sessionsOf([claudeView()]),
    );
    expect(lines.map((l) => [l.name, l.state, l.viewId])).toEqual([
      ["app", "not-yet", claudeView().id],
      ["elsewhere", "checking", undefined],
    ]);
    expect(lines[0].reason).toBe(`${"あ".repeat(80)}…`);
    expect(lines[0].changedAt).toBe(5);
  });
  test("closable first, then not yet, no answer, checking; the newest first within each", () => {
    const r = (id: string, state: CloseRequest["state"], at: number) =>
      request({ sessionId: id, decider: id, cwd: `/w/${id}`, requestedAt: at, state, ...(state !== "checking" && { answeredAt: at + 1 }) });
    const lines = closeRequestLines(
      [r("c1", "checking", 90), r("n1", "no-answer", 80), r("y1", "not-yet", 70), r("ok-old", "closable", 10), r("ok-new", "closable", 60)],
      [],
    );
    expect(lines.map((l) => l.name)).toEqual(["ok-new", "ok-old", "y1", "n1", "c1"]);
  });
  // The app's side of the same file, for an answer the page hasn't told of: src-tauri/src/hatobumi/answers.rs
  test("a line without its session is the one the app makes from the file", () => {
    const lines = closeRequestLines(cases.requests as CloseRequest[], []);
    expect(lines as unknown[]).toEqual(cases.lines);
  });
  test("a reason's whitespace is one space, and a short one isn't cut", () => {
    expect(cutReason("  two\n\nlines  ")).toBe("two lines");
    expect(cutReason("未 push のコミット 2 件。")).toBe("未 push のコミット 2 件");
    expect(cutReason("2 commits not pushed.")).toBe("2 commits not pushed");
    expect(cutReason("👨‍👩‍👧".repeat(81))).toBe(`${"👨‍👩‍👧".repeat(80)}…`);
    expect(cutReason(`${"a".repeat(79)} bc`), "no space before 「…」, as the concierge's lines").toBe(`${"a".repeat(79)}…`);
  });
  test("close requests come first in the Garden's limit", () => {
    expect(sharedLimit(2, 3, 3)).toEqual({ close: 2, reports: 1, more: 2 });
    expect(sharedLimit(4, 1, 3)).toEqual({ close: 3, reports: 0, more: 2 });
    expect(sharedLimit(0, 2, Infinity)).toEqual({ close: 0, reports: 2, more: 0 });
  });
});
