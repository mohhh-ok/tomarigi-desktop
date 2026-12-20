// The report window around the report shown: the list of every report in it, from two on (docs/design/reports.md
// "One window for every report (R21)"). The rows are every report on the app's list (reports_list, reports-changed);
// the mock's come from `mockList`
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MdOutlineViewList } from "react-icons/md";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { t } from "@/lib/i18n";
import { hasWriting, rowName, type ReportDraft, type ReportEntry } from "@/lib/reports";
import { endedNotice, nextShown, showsList, sortRows, type EndedNotice, type ReportRow } from "@/lib/report-list";
import { listenHere } from "@/lib/window-events";
import { MOCK_ROWS } from "./mock-reports";
import { mockLoaded, mockWithdrawn, ReportApp, type Ended, type Mock } from "./report-app";
import { ReportList } from "./report-list";
import { useAppList } from "./use-app-list";
import "./styles/report-list.css";

// The list beside the report from this width: the report's own 720 px with its side list at the right, plus the list
const WIDE_WITH_LIST = "(min-width: 960px)";
const MOCK_ROW_EVERY_MS = 7 * 60_000;
const ENDED_NOTICE_MS = 4_000;

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface MockRow extends ReportRow {
  kind: Mock;
}

/** The mock's rows (`mockList=<kind>,…`, newest first): a session and title each, so the rows can be told apart */
function mockRows(kinds: Mock[], firstTitle?: string): MockRow[] {
  const now = Date.now();
  const titles = new Set<string>();
  return kinds.map((kind, i) => {
    const { entry, draft } = mockLoaded(kind);
    const own = MOCK_ROWS[i % MOCK_ROWS.length];
    // A kind whose own title an earlier row has gets the table's; the first row's can be given (`mockTitle`, for a long one)
    const title = i === 0 && firstTitle ? firstTitle : titles.has(entry.title) ? own.title : entry.title;
    titles.add(title);
    return {
      kind,
      entry: { ...entry, id: `mock-${i + 1}`, title, sentAt: now - i * MOCK_ROW_EVERY_MS, withdrawn: mockWithdrawn(kind) },
      name: own.name,
      writing: !!draft && hasWriting(draft),
    };
  });
}

function useWideWithList(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE_WITH_LIST).matches);
  useEffect(() => {
    const m = window.matchMedia(WIDE_WITH_LIST);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

export function ReportWindow({ id, mock, mockList }: { id: string; mock?: Mock; mockList?: { kinds: Mock[]; shown: number; open: boolean; end?: "sent" | "closed"; firstTitle?: string } }) {
  const [mockRowsNow, setMockRows] = useState<MockRow[]>(() => (mock && mockList ? mockRows(mockList.kinds, mockList.firstTitle) : []));
  const [shown, setShown] = useState(
    () => mockRowsNow[Math.min(mockRowsNow.length - 1, Math.max(0, (mockList?.shown ?? 1) - 1))]?.entry.id ?? id,
  );
  const [listOpen, setListOpen] = useState(!!mockList?.open);
  const wide = useWideWithList();
  // Each report's draft (the mock's; a real one is in its draft.json) and where it was scrolled to, while the window is open
  const drafts = useRef(new Map<string, ReportDraft>());
  const scrolls = useRef(new Map<string, number>());

  // The real list: every report on the app's list. The row shown says whether something is written as it is typed
  const entries = useAppList<ReportEntry>("reports_list", "reports-changed", !mock, undefined, "");
  const [shownWriting, setShownWriting] = useState<{ id: string; writing: boolean } | null>(null);
  const realRows = useMemo<ReportRow[]>(
    () =>
      entries.map((entry) => ({
        entry,
        name: rowName(entry),
        writing: shownWriting?.id === entry.id ? shownWriting.writing : !!entry.writing,
      })),
    [entries, shownWriting],
  );
  const sorted = sortRows(mock ? mockRowsNow : realRows);
  const withList = showsList(sorted);
  const row = sorted.find((r) => r.entry.id === shown);
  const mockRow = row as MockRow | undefined;

  // The row shown left the list (sent, closed, its folder deleted): the next one, by the rows as they were (R21). With
  // none left nothing changes, as the app closes the window
  const before = useRef<ReportRow[]>([]);
  useEffect(() => {
    if (mock) return;
    const gone = !entries.some((e) => e.id === shown) && before.current.some((r) => r.entry.id === shown);
    const next = gone ? nextShown(before.current, shown) : undefined;
    before.current = sortRows(realRows);
    if (next) {
      setShown(next);
      setListOpen(false);
    }
  }, [entries, realRows, shown, mock]);

  // The window's title follows the row shown
  useEffect(() => {
    const title = row
      ? `${row.name} — ${row.entry.title}`
      : mock
        ? `${MOCK_ROWS[0].name} — ${mockLoaded(mock).entry.title}`
        : undefined;
    if (!title) return;
    document.title = title;
    if (inTauri()) void getCurrentWindow().setTitle(title).catch(() => {});
  }, [mock, row]);

  const show = useCallback((next: string) => {
    setShown(next);
    setListOpen(false);
  }, []);

  // A click on another report's line in the concierge shows it here (reports.rs open_window)
  useEffect(() => {
    if (mock) return;
    const off = listenHere<string>("report-show", (e) => show(e.payload));
    return () => void off.then((f) => f());
  }, [mock, show]);

  // What just ended, said for a few seconds over the next report: the window stayed, so the user sees it went (R21)
  const [ended, setEnded] = useState<EndedNotice | null>(null);
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(() => setEnded(null), ENDED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [ended]);

  // A report ended in this window. It names itself: the call that sent it may answer after the row has changed. The
  // real row leaves with the app's list (above); the mock's here
  const onEnded = useCallback(
    ({ id: gone, how, title }: Ended) => {
      const notice = () => endedNotice((t2) => t(how === "sent" ? "reportListSent" : "reportListClosed", t2), title, Date.now());
      if (!mock) return setEnded(notice());
      const next = nextShown(sortRows(mockRowsNow), gone);
      setMockRows(mockRowsNow.filter((r) => r.entry.id !== gone));
      if (!next) return console.info("[mock] window closed");
      setShown(next);
      setEnded(notice());
    },
    [mock, mockRowsNow],
  );
  // The mock's shot of that notice: the row shown ends as soon as the window opens (`mockEnd=sent|closed`)
  const endAtOnce = useRef(mockList?.end);
  useEffect(() => {
    const how = endAtOnce.current;
    endAtOnce.current = undefined;
    if (how && mockRow) onEnded({ id: mockRow.entry.id, how, title: mockRow.entry.title });
  }, [onEnded, mockRow]);

  const onDraft = useCallback(
    (draft: ReportDraft) => {
      drafts.current.set(shown, draft);
      const writing = hasWriting(draft);
      if (!mock) return setShownWriting((now) => (now?.id === shown && now.writing === writing ? now : { id: shown, writing }));
      setMockRows((now) => (now.some((r) => r.entry.id === shown && r.writing !== writing) ? now.map((r) => (r.entry.id === shown ? { ...r, writing } : r)) : now));
    },
    [shown, mock],
  );

  // The list over a narrow window: Esc closes it before anything in the report (the report's keys wait meanwhile).
  // Closed without choosing a row (×, Esc, the backdrop), the focus goes back to the button that opened it
  const overlay = withList && !wide && listOpen;
  const openRef = useRef<HTMLButtonElement>(null);
  const closeList = useCallback(() => {
    setListOpen(false);
    requestAnimationFrame(() => openRef.current?.focus());
  }, []);
  useEffect(() => {
    if (!overlay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      closeList();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlay, closeList]);

  // Every row of the mock's list ended: the window would close (Rust, step 2)
  if (mockList && !row) return <div className="report-window" />;
  const report = (
    <ReportApp
      key={shown}
      id={shown}
      mock={mockRow?.kind ?? mock}
      inWindow={{
        mockEntry: mockRow?.entry,
        mockDraft: mock ? drafts.current.get(shown) : undefined,
        onDraft,
        onEnded,
        othersLeft: sorted.length > 1,
        ended,
        scrollTop: scrolls.current.get(shown),
        onLeave: (top) => scrolls.current.set(shown, top),
        keysPaused: overlay,
      }}
    />
  );
  return (
    <div className={`report-window${withList ? ` report-window-list${wide ? " wide" : " narrow"}` : ""}`}>
      {withList &&
        (wide ? (
          <ReportList rows={sorted} shown={shown} onShow={show} />
        ) : (
          <div className="report-list-bar">
            <button
              type="button"
              ref={openRef}
              className="report-list-open"
              aria-expanded={listOpen}
              onClick={() => setListOpen(true)}
            >
              <MdOutlineViewList aria-hidden />
              {t("reportListOpen", String(sorted.length))}
            </button>
          </div>
        ))}
      <div className="report-window-report" inert={overlay || undefined}>
        {report}
      </div>
      {overlay && (
        <div className="report-list-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeList()}>
          <div className="report-list-panel">
            <ReportList rows={sorted} shown={shown} onShow={show} focusShown onClose={closeList} />
          </div>
        </div>
      )}
    </div>
  );
}
