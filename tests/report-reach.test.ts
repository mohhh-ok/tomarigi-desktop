// Going to the session's pane from the report window (docs/design/reports.md "Going to the session's pane (R22)")
import { describe, expect, test } from "bun:test";
import { changedOwners, reportReach, splitAround, type ReportEntry } from "@/lib/reports";
import type { SessionView } from "@/lib/session-types";

const claudeId = "11111111-2222-3333-4444-555555555555";
const parentId = `root/-w-app/${claudeId}.jsonl`;
const chickId = `${parentId}/agent-abc.jsonl`;
const parent: SessionView = {
  id: parentId,
  project: "app",
  slug: "s",
  state: "working",
  sinceMs: 0,
  chicks: [{ id: chickId, name: "measure scan", state: "working", sinceMs: 0 }],
} as SessionView;

const report = (more: Partial<ReportEntry> = {}): ReportEntry => ({
  id: "r1",
  agent: "claude",
  sessionId: claudeId,
  cwd: "/w/app",
  source: "/w/app/r.md",
  title: "Results",
  sentAt: 1,
  withdrawn: false,
  ...more,
});

const all = () => true;
const none = () => false;

describe("whether the button can be pressed", () => {
  const cases: { name: string; r: ReportEntry; views: SessionView[]; can?: (id: string) => boolean; seen?: string[]; reach: string; target?: string }[] = [
    { name: "its bird, which can be gone to", r: report(), views: [parent], reach: "open", target: parentId },
    { name: "its bird, which can't be gone to", r: report(), views: [parent], can: none, reach: "unknown" },
    { name: "a chick found: the chick's bird", r: report({ chickFile: "agent-abc.jsonl" }), views: [parent], reach: "open", target: chickId },
    { name: "a chick gone, its parent there: the parent's", r: report({ chickFile: "agent-zzz.jsonl" }), views: [parent], reach: "open", target: parentId },
    { name: "withdrawn, its session still running", r: report({ withdrawn: true }), views: [parent], reach: "open", target: parentId },
    { name: "no bird, waiting, its command under a terminal", r: report({ waiterTerminal: true }), views: [], reach: "open" },
    { name: "no bird, waiting, no terminal up its command", r: report({ waiterTerminal: false }), views: [], reach: "unknown" },
    { name: "no bird, withdrawn, its bird seen this run", r: report({ withdrawn: true }), views: [], seen: ["r1"], reach: "ended" },
    { name: "no bird, waiting, its bird seen this run, no terminal", r: report(), views: [], seen: ["r1"], reach: "ended" },
    { name: "no bird, withdrawn, never seen", r: report({ withdrawn: true, waiterTerminal: true }), views: [], reach: "unknown" },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const got = reportReach(c.r, c.views, c.can ?? all, new Set(c.seen ?? []));
      expect(got.reach).toBe(c.reach as never);
      expect(got.viewId).toBe(c.target);
    });
  }
});

describe("the names and reach sent for the report window (R3, R21, R22)", () => {
  const reach = (r: ReportEntry, views: SessionView[]) => reportReach(r, views, all, new Set()).reach;
  test("a name or a reach changed is sent again; the same is not", () => {
    const sent = new Map<string, string>();
    const r = report();
    expect(changedOwners(sent, [r], [], reach)).toEqual({ r1: { name: "app", reach: "unknown" } });
    expect(changedOwners(sent, [r], [], reach)).toBeNull();
    expect(changedOwners(sent, [r], [parent], reach)).toEqual({ r1: { name: "app", reach: "open" } });
  });
  test("a report gone is forgotten; a new one is sent alone", () => {
    const sent = new Map<string, string>();
    changedOwners(sent, [report()], [parent], reach);
    expect(changedOwners(sent, [report({ id: "r2" })], [parent], reach)).toEqual({ r2: { name: "app", reach: "open" } });
    expect(sent.has("r1")).toBe(false);
  });
});

describe("a message split around its marker", () => {
  test("in the middle, first, last and missing", () => {
    expect(splitAround("$NAME$ から · 13:42", "$NAME$")).toEqual(["", " から · 13:42"]);
    expect(splitAround("From $NAME$ · 13:42", "$NAME$")).toEqual(["From ", " · 13:42"]);
    expect(splitAround("13:42 · $NAME$", "$NAME$")).toEqual(["13:42 · ", ""]);
    expect(splitAround("13:42", "$NAME$")).toEqual(["13:42", ""]);
  });
});
