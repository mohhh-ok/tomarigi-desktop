import { afterEach, expect, test } from "bun:test";
import { changedSeen, closableSeen, type ClosableSeen } from "../src/lib/report-closable.ts";
import type { ReportEntry } from "../src/lib/reports.ts";
import { wakeCache } from "../src/lib/session-store.ts";
import { sessionsForReports } from "../src/lib/sessions-for-reports.ts";
import type { SessionView } from "../src/lib/session-types.ts";
import type { RootEntry } from "../src/lib/settings-store.ts";

const claudeId = "11111111-2222-3333-4444-555555555555";
const threadId = "01a23a6c-a596-7b30-920b-26e3a0807b58";
const T = 1_000_000;

const report = (patch: Partial<ReportEntry> = {}): ReportEntry => ({
  id: "r1",
  agent: "claude",
  sessionId: claudeId,
  cwd: "/w/app",
  source: "r.md",
  title: "R",
  sentAt: T,
  withdrawn: false,
  flagged: true,
  ...patch,
});
const view = (id: string, slug: string): SessionView => ({
  id,
  project: "app",
  slug,
  state: "done",
  sinceMs: 0,
  transcript: { path: "~/t.jsonl", size: 5, modified: T + 1, saidAt: T + 2, inputAt: T - 9, turnAt: T - 3 },
});
const roots = [
  { id: "c", kind: "claude", path: "~/.claude/projects", label: "" },
  { id: "x", kind: "codex", path: "~/.codex/sessions", label: "" },
] as unknown as RootEntry[];
const claude = view(`c/-w-app/${claudeId}.jsonl`, "-w-app");
const codex = view(`x/2026/12/26/rollout-2026-12-26T00-00-00-${threadId}.jsonl`, "codex:/w/app");
const noParent = () => undefined;

afterEach(() => wakeCache.clear());

test("what a Claude Code session's bird says", () => {
  const seen = () => closableSeen(report(), sessionsForReports([codex, claude], roots), T, noParent);
  expect(seen()).toEqual({
    root: "~/.claude",
    path: "~/t.jsonl",
    size: 5,
    modified: T + 1,
    jumpPid: null,
    startedAgainAt: T - 3,
    saidAt: T + 2,
    wakePending: false,
    codexChild: false,
  });
  wakeCache.set(claude.id, new Map([["cron", { at: T - 5 }]]));
  expect(seen()?.wakePending).toBe(true);
});

test("a Codex child is told apart by its parent", () => {
  const of = (parentOf: (id: string) => string | undefined) =>
    closableSeen(report({ agent: "codex", sessionId: threadId }), sessionsForReports([claude, codex], roots), T, parentOf);
  expect(of(noParent)).toMatchObject({ root: "~/.codex", codexChild: false });
  expect(of((id) => (id === threadId ? "p" : undefined))?.codexChild).toBe(true);
});

test("no bird, no transcript read or no watched folder: nothing to say", () => {
  const of = (views: SessionView[], among = roots) => closableSeen(report(), sessionsForReports(views, among), T, noParent);
  expect(of([codex])).toBeNull();
  expect(of([{ ...claude, transcript: undefined }])).toBeNull();
  expect(of([claude], [])).toBeNull();
});

test("only the waiting reports with the flag are sent, and only what changed", () => {
  const sent = new Map<string, string>();
  const seen = (size: number) => ({ size }) as ClosableSeen;
  const list = [report(), report({ id: "plain", flagged: undefined }), report({ id: "gone", withdrawn: true }), report({ id: "none" })];
  const send = (reports: ReportEntry[], size: number) => changedSeen(sent, reports, (r) => (r.id === "none" ? null : seen(size)));
  expect(send(list, 1)).toEqual({ r1: seen(1), none: null });
  expect(send(list, 1)).toBeNull();
  expect(send(list, 2)).toEqual({ r1: seen(2) });
  expect(send([], 2)).toBeNull();
  expect(send(list, 2)).toEqual({ r1: seen(2), none: null });
});
