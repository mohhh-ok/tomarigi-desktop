// The round trip of 「このセッションを開く」 (docs/design/reports.md "Going to the session's pane (R22)"): the main
// window going as from the bird, and the report window reading the answer
import { describe, expect, test } from "bun:test";
import { afterAnswer, afterTimeLimit, goToReport, wentLine, type GoWays } from "@/lib/report-go";
import type { ReportEntry } from "@/lib/reports";
import type { SessionView } from "@/lib/session-types";
import { sessionsForReports } from "@/lib/sessions-for-reports";
import type { FocusResult } from "@/lib/focus-result";

const claudeId = "11111111-2222-3333-4444-555555555555";
const birdId = `root/-w-app/${claudeId}.jsonl`;
const bird = { id: birdId, project: "app", slug: "s", state: "working", sinceMs: 0 } as SessionView;
const sessions = sessionsForReports([bird], []);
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

function ways(level: FocusResult["level"]) {
  const calls: string[] = [];
  const w: GoWays = {
    goToSession: async (viewId) => {
      calls.push(`bird ${viewId}`);
      return { level, detail: "" };
    },
    canFocus: () => true,
    focusWaiter: async (id) => {
      calls.push(`waiter ${id}`);
      return { level, detail: "" };
    },
  };
  return { w, calls };
}

describe("the main window going to a report's session", () => {
  test("with its bird: the bird's way, which records the jump, and what it got", async () => {
    const { w, calls } = ways("pane");
    expect(await goToReport(report(), sessions, new Set(), w)).toBe("pane");
    expect(calls).toEqual([`bird ${birdId}`]);
  });
  test("a withdrawn report whose session still runs goes too", async () => {
    const { w, calls } = ways("app");
    expect(await goToReport(report({ withdrawn: true }), sessions, new Set(), w)).toBe("app");
    expect(calls).toEqual([`bird ${birdId}`]);
  });
  test("no bird, waiting under a terminal: the waiting command's way, no bird's jump", async () => {
    const { w, calls } = ways("pane");
    expect(await goToReport(report({ waiterTerminal: true }), [], new Set(), w)).toBe("pane");
    expect(calls).toEqual(["waiter r1"]);
  });
  test("nowhere to go, or not on the list: nothing done", async () => {
    const { w, calls } = ways("pane");
    expect(await goToReport(report({ withdrawn: true }), [], new Set(["r1"]), w)).toBe("none");
    expect(await goToReport(undefined, sessions, new Set(), w)).toBe("none");
    expect(calls).toEqual([]);
  });
});

describe("the report window reading the answer", () => {
  const waiting = { id: "r1", level: "waiting" as const };
  test("the pane reached: nothing to say", () => {
    expect(afterAnswer(waiting, "r1", "pane")).toBeNull();
    expect(wentLine("pane")).toBeNull();
  });
  test("only the terminal, or nothing: a line", () => {
    expect(afterAnswer(waiting, "r1", "app")).toEqual({ id: "r1", level: "app" });
    expect(wentLine("app")).toBe("reportWentApp");
    expect(wentLine("none")).toBe("reportWentNone");
  });
  test("another report's answer, or one to a press already answered, is dropped", () => {
    expect(afterAnswer(waiting, "r2", "app")).toBe(waiting);
    const answered = afterAnswer(waiting, "r1", "none");
    expect(afterAnswer(answered, "r1", "pane")).toBe(answered);
    expect(afterAnswer(null, "r1", "app")).toBeNull();
  });
  test("macOS refused the control of the terminal: the permission's line", () => {
    expect(afterAnswer(waiting, "r1", "permission")).toEqual({ id: "r1", level: "permission" });
    expect(wentLine("permission")).toBe("reportWentPermission");
  });
  test("no answer in time: said as nothing done, and a late answer replaces it", () => {
    const timedOut = afterTimeLimit(waiting, "r1");
    expect(timedOut).toEqual({ id: "r1", level: "none", timedOut: true });
    expect(afterAnswer(timedOut, "r1", "pane")).toBeNull();
    expect(afterAnswer(timedOut, "r1", "permission")).toEqual({ id: "r1", level: "permission" });
    expect(afterAnswer(timedOut, "r2", "pane")).toBe(timedOut);
    // The time limit of a press already answered, or of another report, changes nothing
    const answered = { id: "r1", level: "app" as const };
    expect(afterTimeLimit(answered, "r1")).toBe(answered);
    expect(afterTimeLimit(waiting, "r2")).toBe(waiting);
  });
});
