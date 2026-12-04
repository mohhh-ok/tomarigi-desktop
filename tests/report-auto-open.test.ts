// A report's window opening by itself when it comes (docs/design/reports.md R17, "Opening by itself")
import { describe, expect, test } from "bun:test";
import { autoOpenIds, type ReportEntry } from "@/lib/reports";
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
