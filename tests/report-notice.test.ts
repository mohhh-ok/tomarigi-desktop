// What goes from the report code to its host and to the app (docs/design/reports-app.md "The border on the page"): which
// reports and answers are told of, and what is checked right before a pane is closed
import { describe, expect, test } from "bun:test";
import { answersToNotice, paneChecks, type CloseRequest, type CloseRequestLine } from "@/lib/close-requests";
import { NOTICE_FRESH_MS } from "@/lib/report-host";
import { reportsToNotice, type ReportEntry } from "@/lib/reports";
import { sessionsForReports } from "@/lib/sessions-for-reports";
import type { SessionView } from "@/lib/session-types";
import type { RootEntry } from "@/lib/settings-store";

const T = 1_000_000;
const sessionId = "11111111-2222-3333-4444-555555555555";

describe("telling of a report", () => {
  const report = (id: string, more: Partial<ReportEntry> = {}): ReportEntry => ({
    id,
    agent: "claude",
    sessionId,
    cwd: "/w/app",
    source: "r.md",
    title: "R",
    sentAt: T,
    withdrawn: false,
    ...more,
  });
  const ids = (seen: Set<string>, reports: ReportEntry[], now: number) => reportsToNotice(seen, reports, now).map((r) => r.id);

  test("once, when it is first seen", () => {
    const seen = new Set<string>();
    expect(ids(seen, [report("a")], T + 1)).toEqual(["a"]);
    expect(ids(seen, [report("a"), report("b")], T + 2)).toEqual(["b"]);
  });
  test("one sent a minute ago or longer isn't, now or later", () => {
    const seen = new Set<string>();
    expect(ids(seen, [report("a")], T + NOTICE_FRESH_MS)).toEqual([]);
    expect([...seen]).toEqual(["a"]);
    expect(ids(seen, [report("a", { sentAt: T + NOTICE_FRESH_MS })], T + NOTICE_FRESH_MS)).toEqual([]);
  });
  test("a withdrawn one isn't, and is once it waits again", () => {
    const seen = new Set<string>();
    expect(ids(seen, [report("a", { withdrawn: true })], T)).toEqual([]);
    expect(ids(seen, [report("a")], T)).toEqual(["a"]);
  });
});

describe("telling of an answer", () => {
  const line = (more: Partial<CloseRequestLine> = {}) => ({ key: "claude-a", name: "app", state: "closable", changedAt: T, ...more }) as CloseRequestLine;

  test("once for each answer; checking isn't told", () => {
    const told = new Map<string, number>();
    expect(answersToNotice(told, [line({ state: "checking" })], T)).toEqual([]);
    expect(told.size).toBe(0);
    expect(answersToNotice(told, [line()], T + 1)).toEqual([line()]);
    expect(answersToNotice(told, [line()], T + 2)).toEqual([]);
    const next = line({ state: "not-yet", changedAt: T + 3 });
    expect(answersToNotice(told, [next], T + 4)).toEqual([next]);
  });
  test("one that came a minute ago or longer isn't, now or later", () => {
    const told = new Map<string, number>();
    expect(answersToNotice(told, [line()], T + NOTICE_FRESH_MS)).toEqual([]);
    expect(told.get("claude-a")).toBe(T);
    expect(answersToNotice(told, [line()], T + 1)).toEqual([]);
  });
});

describe("what is checked before a pane is closed", () => {
  const threadId = "01a23a6c-a596-7b30-920b-26e3a0807b58";
  const roots = [
    { id: "c", kind: "claude", path: "~/.claude/projects", label: "" },
    { id: "x", kind: "codex", path: "~/.codex/sessions", label: "" },
  ] as unknown as RootEntry[];
  const transcript = { path: "~/t.jsonl", size: 5, modified: T + 1, saidAt: T + 2, inputAt: T - 9, turnAt: T - 3 };
  const bird = (id: string, slug: string): SessionView => ({ id, project: "app", slug, state: "done", sinceMs: 0, transcript });
  const claude = bird(`c/-w-app/${sessionId}.jsonl`, "-w-app");
  const codex = bird(`x/2026/12/26/rollout-2026-12-26T00-00-00-${threadId}.jsonl`, "codex:/w/app");
  const request = (agent: "claude" | "codex", id: string): CloseRequest => ({
    v: 1,
    agent,
    sessionId: id,
    decider: id,
    reportId: "r",
    cwd: "/w/app",
    requestedAt: T,
    state: "closable",
    answeredAt: T,
    idleAt: T + 9,
  });

  test("the request, the watched folder's agent directory, and the transcript whole, as the scan read it", () => {
    const requests = [request("claude", sessionId), request("codex", threadId)];
    expect(paneChecks(requests, sessionsForReports([claude, codex], roots))).toEqual([
      { key: `claude-${sessionId}`, args: { request: requests[0], root: "~/.claude", transcript, jumpPid: null } },
      { key: `codex-${threadId}`, args: { request: requests[1], root: "~/.codex", transcript, jumpPid: null } },
    ]);
  });
  test("in no watched folder: none", () => {
    expect(paneChecks([request("claude", sessionId)], sessionsForReports([claude], []))).toEqual([]);
  });
});
