// One window for every report (docs/design/reports.md "One window for every report (R21)")
import { describe, expect, test } from "bun:test";
import { closeAllCounts, endedNotice, nextShown, rowCloseStep, rowTime, rowWriting, shortTitle, showsList, sortRows, type ReportRow } from "../src/lib/report-list";
import { hasWriting, reportLines, type ReportDraft } from "../src/lib/reports";
import drafts from "./fixtures/report-draft-writing.json";

// The same table as reports.rs's test of draft_has_writing, so a row's 「書きかけ」 from the app and from the draft being
// typed can't drift
describe("whether a draft has something written", () => {
  for (const c of drafts as { name: string; draft: Partial<ReportDraft>; writing: boolean }[]) {
    test(c.name, () => {
      const draft = { comments: [], note: "", ...c.draft } as ReportDraft;
      expect(hasWriting(draft)).toBe(c.writing);
    });
  }
});

const row = (id: string, sentAt: number, withdrawn = false): ReportRow => ({
  entry: { id, agent: "claude", sessionId: "s", cwd: "/w", source: "r.md", title: id, sentAt, withdrawn },
  name: id,
  writing: false,
});

describe("the list's order", () => {
  test("newest first, the same order as the concierge's lines", () => {
    const rows = [row("a", 1), row("b", 3), row("c", 2)];
    expect(sortRows(rows).map((r) => r.entry.id)).toEqual(["b", "c", "a"]);
    expect(reportLines(rows.map((r) => r.entry), 9).shown.map((r) => r.id)).toEqual(["b", "c", "a"]);
  });
  test("a withdrawn report keeps its row", () => {
    expect(sortRows([row("a", 1, true), row("b", 2)]).map((r) => r.entry.id)).toEqual(["b", "a"]);
  });
  test("shown with one row and more", () => {
    expect(showsList([])).toBe(false);
    expect(showsList([row("a", 1)])).toBe(true);
    expect(showsList([row("a", 1), row("b", 2)])).toBe(true);
  });
});

describe("the next report after one ends", () => {
  const rows = [row("a", 3), row("b", 2), row("c", 1)];
  test.each([
    ["a", "b"],
    ["b", "c"],
    ["c", "b"],
  ])("after %s, %s", (gone, next) => expect(nextShown(rows, gone)).toBe(next));
  test("none after the only one", () => expect(nextShown([row("a", 1)], "a")).toBeUndefined());
  test("a report not on the list gives the first", () => expect(nextShown(rows, "x")).toBe("a"));
});

// docs/design/reports.md "Closing one report from its row, and every report from the window (R24)"
describe("a row's close button", () => {
  test.each([
    [false, false, "endHere"],
    [true, false, "endShown"],
    [false, true, "ask"],
    [true, true, "ask"],
  ] as const)("shown %p, written %p: %s", (shown, writing, step) => expect(rowCloseStep({ shown, writing })).toBe(step));

  test("what the window last saw of a draft comes before the app's list, which says so only once it is saved", () => {
    const entry = { ...row("a", 1).entry, writing: true };
    expect(rowWriting(entry, new Map())).toBe(true);
    expect(rowWriting(entry, new Map([["a", false]]))).toBe(false);
    expect(rowWriting({ ...entry, writing: false }, new Map([["a", true]]))).toBe(true);
    expect(rowWriting({ ...entry, writing: undefined }, new Map())).toBe(false);
  });
});

describe("what the window's close dialog counts", () => {
  test("every row, and those with something written", () => {
    const rows = [row("a", 3), { ...row("b", 2), writing: true }, { ...row("c", 1, true), writing: true }];
    expect(closeAllCounts(rows)).toEqual({ ids: ["a", "b", "c"], written: 2 });
    expect(closeAllCounts([row("a", 1)])).toEqual({ ids: ["a"], written: 0 });
  });
});

describe("the notice after a report ends", () => {
  test("the words around the title are kept apart from it", () => {
    const n = endedNotice((title) => `「${title}」を AI に送りました`, "タグのページ", 5);
    expect(n).toEqual({ before: "「", title: "タグのページ", after: "」を AI に送りました", at: 5 });
  });
  test("a title at the start or the end", () => {
    expect(endedNotice((x) => `${x} closed`, "A", 0)).toMatchObject({ before: "", title: "A", after: " closed" });
    expect(endedNotice((x) => `Closed ${x}`, "A", 0)).toMatchObject({ before: "Closed ", title: "A", after: "" });
  });
});

describe("the title in the notice after a report ends", () => {
  test("a short title stays whole", () => expect(shortTitle("タグのページを作りました")).toBe("タグのページを作りました"));
  test("a very long one is cut with an ellipsis, as long as the limit", () => {
    const cut = shortTitle("a".repeat(40), 10);
    expect(cut).toBe(`${"a".repeat(9)}…`);
    expect([...cut].length).toBe(10);
  });
  test("an emoji isn't split", () => expect(shortTitle("😀😀😀😀", 3)).toBe("😀😀…"));
  test("no space before the ellipsis", () => expect(shortTitle("abc defgh", 5)).toBe("abc…"));
});

describe("when a report came", () => {
  const now = Date.UTC(2026, 11, 20, 4, 30); // 13:30 in Tokyo
  test("today: the clock time", () => {
    expect(rowTime(Date.UTC(2026, 11, 20, 4, 2), now, "ja", "Asia/Tokyo")).toBe("13:02");
    expect(rowTime(Date.UTC(2026, 11, 20, 4, 2), now, "en", "Asia/Tokyo")).toBe("13:02");
  });
  test("another day: the date and the clock time", () => {
    expect(rowTime(Date.UTC(2026, 11, 19, 4, 2), now, "ja", "Asia/Tokyo")).toBe("12/19 13:02");
  });
  test("the day is the shown zone's: 00:10 in Tokyo is today, though it is yesterday in UTC", () => {
    expect(rowTime(Date.UTC(2026, 11, 19, 15, 10), now, "ja", "Asia/Tokyo")).toBe("00:10");
  });
});
