// One window for every report (docs/design/reports.md "One window for every report (R21)")
import { describe, expect, test } from "bun:test";
import { anyWritten, closeAllCounts, closeWords, endedNotice, isUnsent, nextShown, NOTHING_WRITTEN, rowCloseStep, rowTime, rowWritten, shortTitle, showsList, sortRows, type ReportRow } from "../src/lib/report-list";
import { OpenReports } from "../src/lib/open-reports";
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
  written: NOTHING_WRITTEN,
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
  ] as const)("shown %p, written %p: %s", (shown, written, step) => expect(rowCloseStep({ shown, written })).toBe(step));

  test("what the window last saw of a draft comes before the app's list, which says so only once it is saved", () => {
    const entry = { ...row("a", 1).entry, writing: true };
    expect(rowWritten(entry, new Map())).toEqual({ ...NOTHING_WRITTEN, draft: true });
    expect(rowWritten(entry, new Map([["a", false]]))).toEqual(NOTHING_WRITTEN);
    expect(rowWritten({ ...entry, writing: undefined, secretsSaved: true }, new Map())).toEqual({ ...NOTHING_WRITTEN, saved: true });
  });

  test("a value entered is what the window holds now, and one saved stays so once either side says it (#85)", () => {
    const { entry } = row("a", 1);
    const open = new OpenReports();
    open.change("a", { entered: new Map([[0, "x"]]) });
    expect(rowWritten(entry, new Map(), open.of("a"))).toEqual({ ...NOTHING_WRITTEN, entered: true });
    // Saved while another report is shown: the page that would have said so is gone
    open.change("a", { entered: new Map() });
    expect(rowWritten({ ...entry, secretsSaved: true }, new Map([["a", false]]), open.of("a"))).toEqual({ ...NOTHING_WRITTEN, saved: true });
    open.change("a", { looks: [{ label: "", file: "", key: "", saved: true, outside: false, shMisreads: false }] });
    expect(rowWritten(entry, new Map(), open.of("a"))).toEqual({ ...NOTHING_WRITTEN, saved: true });
  });

  test("what counts as written, and what is lost", () => {
    expect([NOTHING_WRITTEN, ...ONE].map(anyWritten)).toEqual([false, true, true, true]);
    expect([NOTHING_WRITTEN, ...ONE].map(isUnsent)).toEqual([false, true, true, false]);
  });
});

const ONE = (["draft", "entered", "saved"] as const).map((what) => ({ ...NOTHING_WRITTEN, [what]: true }));

describe("what the window's close dialog counts", () => {
  test("every row, and those that lose something: a saved secret stays", () => {
    const rows = [row("a", 3), ...ONE.map((written, i) => ({ ...row(`b${i}`, 2 - i, false), written }))];
    expect(closeAllCounts(rows)).toEqual({ ids: ["a", "b0", "b1", "b2"], written: 2, entered: true, told: [{ say: "reportSecretCloseSaved", titles: [] }] });
    expect(closeAllCounts([row("a", 1)])).toEqual({ ids: ["a"], written: 0, entered: false, told: [{ say: "reportCloseAllDetailOne", titles: [] }] });
  });
  test("a saved secret whose agent no longer waits has to be told of by the user", () => {
    const saved = { ...NOTHING_WRITTEN, saved: true };
    const gone = { ...row("a", 1, true), written: saved };
    const bare = (...says: string[]) => says.map((say) => ({ say, titles: [] }) as never);
    expect(closeAllCounts([gone]).told).toEqual(bare("reportSecretWithdrawnSaved"));
    expect(closeAllCounts([gone, row("b", 2)]).told).toEqual(bare("reportCloseAllDetail", "reportSecretWithdrawnSaved"));
    expect(closeAllCounts([row("a", 1, true)]).told).toEqual(bare("reportCloseAllDetailOne"));
  });
  test("said together, each of the two names its reports", () => {
    const written = { ...NOTHING_WRITTEN, saved: true };
    const rows = [{ ...row("a", 4, true), written }, { ...row("b", 3), written }, row("c", 2), { ...row("d", 1, true), written }];
    expect(closeAllCounts(rows).told).toEqual([
      { say: "reportSecretCloseSaved", titles: ["b"] },
      { say: "reportSecretWithdrawnSaved", titles: ["a", "d"] },
    ]);
  });
});

describe("the question before a report closes", () => {
  test("says what is lost and what stays", () => {
    const [draft, entered, saved] = ONE;
    expect(closeWords(draft, false)).toMatchObject({ ask: "reportCloseAsk", details: ["reportCloseAskDetail"], end: "reportDiscard" });
    expect(closeWords(entered, false)).toMatchObject({ details: ["reportSecretCloseDetail", "reportSecretCloseEntered"], end: "reportDiscard" });
    expect(closeWords(saved, false)).toMatchObject({ details: ["reportSecretCloseDetail", "reportSecretCloseSaved"], end: "reportClose" });
    expect(closeWords(saved, true)).toMatchObject({ details: ["reportSecretWithdrawnSaved"], end: "reportClose" });
    expect(closeWords({ draft: true, entered: true, saved: true }, true)).toMatchObject({
      details: ["reportWithdrawnCloseAskDetail", "reportSecretCloseEntered", "reportSecretWithdrawnSaved"],
      end: "reportWithdrawnCloseDo",
    });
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
