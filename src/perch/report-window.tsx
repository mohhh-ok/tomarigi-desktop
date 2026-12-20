// The report window around the report shown: the list of every report in it, from two on (docs/design/reports.md
// "One window for every report (R21)"). Step 1: the list comes from the mock (`mockList`); a real window still holds its
// own report only, until Rust gives it the list (step 2)
import { useCallback, useEffect, useRef, useState } from "react";
import { MdOutlineViewList } from "react-icons/md";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { t } from "@/lib/i18n";
import { hasWriting, type ReportDraft } from "@/lib/reports";
import { nextShown, showsList, sortRows, type ReportRow } from "@/lib/report-list";
import { MOCK_ROWS } from "./mock-reports";
import { mockLoaded, mockWithdrawn, ReportApp, type Mock } from "./report-app";
import { ReportList } from "./report-list";
import "./styles/report-list.css";

// The list beside the report from this width: the report's own 720 px with its side list at the right, plus the list
const WIDE_WITH_LIST = "(min-width: 960px)";
const MOCK_ROW_EVERY_MS = 7 * 60_000;

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface MockRow extends ReportRow {
  kind: Mock;
}

/** The mock's rows (`mockList=<kind>,…`, newest first): a session and title each, so the rows can be told apart */
function mockRows(kinds: Mock[]): MockRow[] {
  const now = Date.now();
  const titles = new Set<string>();
  return kinds.map((kind, i) => {
    const { entry, draft } = mockLoaded(kind);
    const own = MOCK_ROWS[i % MOCK_ROWS.length];
    // A kind whose own title an earlier row has gets the table's
    const title = titles.has(entry.title) ? own.title : entry.title;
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

export function ReportWindow({ id, mock, mockList }: { id: string; mock?: Mock; mockList?: { kinds: Mock[]; shown: number; open: boolean } }) {
  const [rows, setRows] = useState<MockRow[]>(() => (mock && mockList ? mockRows(mockList.kinds) : []));
  const [shown, setShown] = useState(() => rows[Math.min(rows.length - 1, Math.max(0, (mockList?.shown ?? 1) - 1))]?.entry.id ?? id);
  const [listOpen, setListOpen] = useState(!!mockList?.open);
  const wide = useWideWithList();
  // Each report's draft (the mock's; a real one is in its draft.json) and where it was scrolled to, while the window is open
  const drafts = useRef(new Map<string, ReportDraft>());
  const scrolls = useRef(new Map<string, number>());

  const sorted = sortRows(rows) as MockRow[];
  const withList = showsList(sorted);
  const row = sorted.find((r) => r.entry.id === shown);

  // The window's title follows the row shown (the mock's; a real window's is Rust's until step 2)
  useEffect(() => {
    if (!mock) return;
    const title = row ? `${row.name} — ${row.entry.title}` : `${MOCK_ROWS[0].name} — ${mockLoaded(mock).entry.title}`;
    document.title = title;
    if (inTauri()) void getCurrentWindow().setTitle(title).catch(() => {});
  }, [mock, row]);

  const show = useCallback((next: string) => {
    setShown(next);
    setListOpen(false);
  }, []);

  const onEnded = useCallback(() => {
    const next = nextShown(sortRows(rows), shown);
    if (!next) console.info("[mock] window closed");
    setRows(rows.filter((r) => r.entry.id !== shown));
    if (next) setShown(next);
  }, [rows, shown]);

  const onDraft = useCallback(
    (draft: ReportDraft) => {
      drafts.current.set(shown, draft);
      const writing = hasWriting(draft);
      setRows((now) => (now.some((r) => r.entry.id === shown && r.writing !== writing) ? now.map((r) => (r.entry.id === shown ? { ...r, writing } : r)) : now));
    },
    [shown],
  );

  // The list over a narrow window: Esc closes it before anything in the report (the report's keys wait meanwhile)
  const overlay = withList && !wide && listOpen;
  useEffect(() => {
    if (!overlay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      setListOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlay]);

  // Every row of the mock's list ended: the window would close (Rust, step 2)
  if (mockList && !row) return <div className="report-window" />;
  const report = (
    <ReportApp
      key={shown}
      id={shown}
      mock={row?.kind ?? mock}
      inWindow={{
        mockEntry: row?.entry,
        mockDraft: drafts.current.get(shown),
        onDraft,
        onEnded,
        scrollTop: scrolls.current.get(shown),
        onLeave: (top) => scrolls.current.set(shown, top),
        keysPaused: overlay,
      }}
    />
  );
  if (!withList) return <div className="report-window">{report}</div>;
  return (
    <div className={`report-window report-window-list${wide ? " wide" : " narrow"}`}>
      {wide ? (
        <ReportList rows={sorted} shown={shown} onShow={show} />
      ) : (
        <div className="report-list-bar">
          <button type="button" className="report-list-open" aria-expanded={listOpen} onClick={() => setListOpen(true)}>
            <MdOutlineViewList aria-hidden />
            {t("reportListOpen", String(sorted.length))}
          </button>
        </div>
      )}
      <div className="report-window-report" inert={overlay || undefined}>
        {report}
      </div>
      {overlay && (
        <div className="report-list-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setListOpen(false)}>
          <div className="report-list-panel">
            <ReportList rows={sorted} shown={shown} onShow={show} focusShown />
          </div>
        </div>
      )}
    </div>
  );
}
