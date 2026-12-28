// A report's window opening by itself when it comes (docs/design/reports.md R17, "Opening by itself")
import { describe, expect, test } from "bun:test";
import { autoOpenChoices, autoOpenIds, changedOwners, reportWindowTitle, rowName, type ReportEntry } from "@/lib/reports";
import type { SessionView } from "@/lib/session-types";
import { sessionsForReports } from "@/lib/sessions-for-reports";
import { fromFile, toFile } from "@/lib/settings-file-fields";

const report = (id: string, more: Partial<ReportEntry> = {}): ReportEntry => ({
  id,
  agent: "claude",
  sessionId: "s",
  cwd: "/w",
  source: "/w/r.md",
  title: id,
  sentAt: 1,
  withdrawn: false,
  ...more,
});

describe("autoOpenIds", () => {
  test("off opens nothing", () => {
    expect(autoOpenIds([report("a")], new Set(), false)).toEqual([]);
  });

  test("on opens what is new, not withdrawn and never opened", () => {
    const list = [report("new"), report("gone", { withdrawn: true }), report("seen", { opened: true })];
    expect(autoOpenIds(list, new Set(), true)).toEqual(["new"]);
  });

  test("a report is tried once a run", () => {
    const tried = new Set<string>();
    expect(autoOpenIds([report("a")], tried, true)).toEqual(["a"]);
    expect(autoOpenIds([report("a"), report("b")], tried, true)).toEqual(["b"]);
  });

  test("turning it on leaves the reports already waiting; the next one opens", () => {
    const tried = new Set<string>();
    autoOpenIds([report("waiting")], tried, false);
    expect(autoOpenIds([report("waiting")], tried, true)).toEqual([]);
    expect(autoOpenIds([report("waiting"), report("next")], tried, true)).toEqual(["next"]);
  });

  test("at launch, with it on, a report never opened opens and one opened before doesn't", () => {
    const list = [report("came-while-closed"), report("left-open", { opened: true })];
    expect(autoOpenIds(list, new Set(), true)).toEqual(["came-while-closed"]);
  });

  test("several at once open in the list's order", () => {
    expect(autoOpenIds([report("1"), report("2"), report("3")], new Set(), true)).toEqual(["1", "2", "3"]);
  });
});

describe("autoOpenChoices, the reason logged for each report tried", () => {
  const list = [report("new"), report("gone", { withdrawn: true }), report("seen", { opened: true })];

  test("on: each report with why it opens or not", () => {
    expect(autoOpenChoices(list, new Set(), true)).toEqual([
      { id: "new", open: true, why: "opens" },
      { id: "gone", open: false, why: "withdrawn" },
      { id: "seen", open: false, why: "opened before" },
    ]);
  });

  test("off: every report is tried and none opens", () => {
    expect(autoOpenChoices(list, new Set(), false).map((c) => c.why)).toEqual(["setting off", "setting off", "setting off"]);
  });

  test("a report tried before is left out, so it is logged once a run", () => {
    const tried = new Set<string>();
    autoOpenChoices([report("a")], tried, true);
    expect(autoOpenChoices([report("a"), report("b")], tried, true)).toEqual([{ id: "b", open: true, why: "opens" }]);
  });

  test("a report first seen withdrawn is tried then, and doesn't open when it shows again", () => {
    const tried = new Set<string>();
    expect(autoOpenChoices([report("a", { withdrawn: true })], tried, true)).toEqual([
      { id: "a", open: false, why: "withdrawn" },
    ]);
    expect(autoOpenChoices([report("a")], tried, true)).toEqual([]);
  });
});

// The names alone of what is sent (the reach has its own tests in report-reach.test.ts)
const changedNames = (sent: Map<string, string>, reports: ReportEntry[], views: SessionView[]) => {
  const changed = changedOwners(sent, reports, sessionsForReports(views, []), () => "open");
  return changed && Object.fromEntries(Object.entries(changed).map(([id, o]) => [id, o.name]));
};

describe("the names sent for the report window's rows (R3, R21)", () => {
  const sessionId = "11111111-2222-3333-4444-555555555555";
  const bird: SessionView = { id: `root/-w-app/${sessionId}.jsonl`, project: "app", slug: "s", state: "working", sinceMs: 0 };
  const r = report("a", { sessionId, cwd: "/w/somewhere", title: "Results" });
  const other = report("b", { cwd: "/w/other" });

  test("before the sessions are read, the folder's name; then the bird's", () => {
    const sent = new Map<string, string>();
    expect(reportWindowTitle(r, [])).toBe("somewhere — Results");
    expect(changedNames(sent, [r], [])).toEqual({ a: "somewhere" });
    expect(changedNames(sent, [r], [bird])).toEqual({ a: "app" });
  });

  test("the same names: nothing to send", () => {
    const sent = new Map<string, string>();
    changedNames(sent, [r, other], [bird]);
    expect(changedNames(sent, [r, other], [bird])).toBeNull();
  });

  test("a new report: only its name", () => {
    const sent = new Map<string, string>();
    changedNames(sent, [r], [bird]);
    expect(changedNames(sent, [r, other], [bird])).toEqual({ b: "other" });
  });

  test("a report that left the list is forgotten", () => {
    const sent = new Map([["a", "app"]]);
    expect(changedNames(sent, [], [bird])).toBeNull();
    expect(sent.size).toBe(0);
  });

  test("a row's name before one is sent is its folder's", () => {
    expect(rowName(r)).toBe("somewhere");
    expect(rowName({ ...r, name: "app" })).toBe("app");
  });
});

describe("the settings file's openReportsOnArrival", () => {
  test("nothing saved is off", () => {
    expect(toFile("openReportsOnArrival", undefined)).toBe(false);
    expect(fromFile("openReportsOnArrival", undefined)).toBeUndefined();
  });

  test("both ways", () => {
    expect(toFile("openReportsOnArrival", true)).toBe(true);
    expect(fromFile("openReportsOnArrival", true)).toBe(true);
    expect(fromFile("openReportsOnArrival", "yes")).toBeUndefined();
  });
});
