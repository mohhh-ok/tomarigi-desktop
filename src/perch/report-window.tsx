// The report window around the report shown: the list of every report in it (docs/design/reports.md "One window for
// every report (R21)"), each row's close button and the window's close (R24, "Closing one report from its row, and
// every report from the window (R24)"). The rows are every report on the app's list (reports_list, reports-changed);
// the mock's come from `mockList`
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MdOutlineViewList } from "react-icons/md";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { t, uiIsJapanese } from "@/lib/i18n";
import { hasWriting, rowName, type ReportDraft, type ReportEntry } from "@/lib/reports";
import {
  anyWritten,
  closeAllCounts,
  endedNotice,
  nextShown,
  NOTHING_WRITTEN,
  rowCloseStep,
  rowWritten,
  showsList,
  sortRows,
  type CloseAllCounts,
  type EndedNotice,
  type ReportRow,
} from "@/lib/report-list";
import { OpenReports } from "@/lib/open-reports";
import { listenHere } from "@/lib/window-events";
import { answered as isAnswered, answerMark, type AnswerLine } from "@/lib/report-answers";
import { APP_NAME, THIS_APP } from "@/lib/this-app";
import { afterAnswer, afterTimeLimit, GO_ANSWER_MS, type GoLevel, type GoState } from "@/lib/report-go";
import type { ReportReach } from "@/lib/reports";
import type { NotReady } from "@/lib/report-skill";
import { PermissionBand, ReportSessionLine } from "./report-session-line";
import { MOCK_ROWS, mockGalleryRows } from "./mock-reports";
import { mockLoaded, mockWithdrawn, ReportApp, type Ended, type Mock } from "./report-app";
import { ReportAnswers, SettingsButton } from "./report-answers";
import { ReportEmpty } from "./report-empty";
import { ReportList } from "./report-list";
import { ReportCloseAll } from "./report-close-all";
import { useAppList } from "./use-app-list";
import { useNotReady } from "./use-report-not-ready";
import { useReportAnswers } from "./use-report-answers";
import { useNoHistory, useReportKeysOver } from "./use-report-keys";
import "./styles/report-list.css";

// The list beside the report from this width: the report's own 720 px with its side list at the right, plus the list
const WIDE_WITH_LIST = "(min-width: 960px)";
const MOCK_ROW_EVERY_MS = 7 * 60_000;
const ENDED_NOTICE_MS = { sent: 4_000, closed: 4_000, askedToClose: 8_000, sessionClosed: 4_000 } as const satisfies Record<Ended["how"], number>;
const ENDED_WORDS = {
  sent: "reportListSent",
  askedToClose: "reportListAskedToClose",
  closed: "reportListClosed",
  sessionClosed: "reportListSessionClosed",
} as const satisfies Record<Ended["how"], string>;
// How long the result of a press on 「このセッションを開く」 stays (R22)
const WENT_NOTICE_MS = 8_000;
const MOCK_ANSWER_MS = 300;

/** The mock's flags for R22: each row's reach (`mockReach`, by row; `none` for not sent yet), the answer to a press
 * (`mockWent`; `silent` never answers) and a press as the window opens (`mockPress`) */
export interface MockGo {
  reach?: (ReportReach | "none")[];
  went?: GoLevel | "silent";
  press?: boolean;
}
// The mock's report that comes while the window's close dialog is open (`mockArrive=1`)
const MOCK_ARRIVE_MS = 2_000;

// Without the concierge the window has what the concierge shows: the answers to close requests, how to ask for a report
// when none is there, and the way to the settings (docs/design/reports-app.md "The report window in Hatobumi")
const ON_ITS_OWN = THIS_APP === "hatobumi";
// `shown` with no report in the window
const NO_REPORT = "";
// The app closes the window when its last report ends, unless an answer is in it. Until then the ended report stays, so
// the page for no report doesn't flash
const EMPTY_AFTER_MS = 300;

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface MockRow extends ReportRow {
  kind: Mock;
}

export interface MockList {
  kinds: Mock[];
  shown: number;
  open: boolean;
  end?: Ended["how"];
  firstTitle?: string;
  // Asked as soon as the window opens, for the shots (nothing presses in the app's window): the window's close dialog,
  // or the shown row's close button
  ask?: "all" | "row";
  // A report comes 2 s after the window's close dialog opens
  arrive?: boolean;
}

/** The mock's rows (`mockList=<kind>,…`, newest first): a session and title each, so the rows can be told apart */
function mockRows(kinds: Mock[], firstTitle?: string, reach?: MockGo["reach"]): MockRow[] {
  const now = Date.now();
  const titles = new Set<string>();
  // The gallery's list has its own sessions and titles in the page's language (MOCK_ROWS is English)
  const gallery = kinds[0] === "gallery" ? mockGalleryRows(uiIsJapanese()) : undefined;
  return kinds.map((kind, i) => {
    const { entry, draft } = mockLoaded(kind);
    const own = gallery?.[i % gallery.length] ?? MOCK_ROWS[i % MOCK_ROWS.length];
    // A kind whose own title an earlier row has gets the table's; the first row's can be given (`mockTitle`, for a long one)
    const title = gallery ? own.title : i === 0 && firstTitle ? firstTitle : titles.has(entry.title) ? own.title : entry.title;
    titles.add(title);
    const r = reach?.[i] ?? "open";
    const g = gallery?.[i % gallery.length];
    return {
      kind,
      entry: {
        ...entry,
        id: `mock-${i + 1}`,
        title,
        ...(g && { agent: g.agent }),
        sentAt: now - (g ? g.agoMs : i * MOCK_ROW_EVERY_MS),
        withdrawn: mockWithdrawn(kind),
        reach: r === "none" ? undefined : r,
        writing: !!draft && hasWriting(draft),
      },
      name: own.name,
      written: NOTHING_WRITTEN,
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

export function ReportWindow({
  id,
  mock,
  mockList,
  mockGo,
  mockEmpty,
  mockNotReady,
  mockAnswers,
}: {
  id: string;
  mock?: Mock;
  mockList?: MockList;
  mockGo?: MockGo;
  mockEmpty?: boolean;
  mockNotReady?: NotReady;
  mockAnswers?: AnswerLine[];
}) {
  const [mockRowsNow, setMockRows] = useState<MockRow[]>(() =>
    mock && mockList ? mockRows(mockList.kinds, mockList.firstTitle, mockGo?.reach) : [],
  );
  const [shown, setShown] = useState(
    () => mockRowsNow[Math.min(mockRowsNow.length - 1, Math.max(0, (mockList?.shown ?? 1) - 1))]?.entry.id ?? (mockEmpty ? NO_REPORT : id),
  );
  const [listOpen, setListOpen] = useState(!!mockList?.open);
  const wide = useWideWithList();
  // Each report's draft (the mock's; a real one is in its draft.json) and where it was scrolled to, while the window is open
  const drafts = useRef(new Map<string, ReportDraft>());
  const scrolls = useRef(new Map<string, number>());
  const failedDrafts = useRef(new Map<string, ReportDraft>());
  const [open] = useState(() => new OpenReports());
  const held = useSyncExternalStore(open.subscribe, open.all);
  // Whether each report's draft has something written, as this window last saw it (rowWritten)
  const [seen, setSeen] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  // The real list: every report on the app's list
  const entries = useAppList<ReportEntry>("reports_list", "reports-changed", !mock, undefined, "");
  const realRows = useMemo<ReportRow[]>(
    () => entries.map((entry) => ({ entry, name: rowName(entry), written: rowWritten(entry, seen, held.get(entry.id)) })),
    [entries, seen, held],
  );
  const mockRowsSeen = useMemo<MockRow[]>(
    () => mockRowsNow.map((r) => ({ ...r, written: rowWritten(r.entry, seen, held.get(r.entry.id)) })),
    [mockRowsNow, seen, held],
  );
  const sorted = sortRows(mock ? mockRowsSeen : realRows);
  const withList = ON_ITS_OWN || showsList(sorted);
  const empty = ON_ITS_OWN && shown === NO_REPORT;
  const row = sorted.find((r) => r.entry.id === shown);
  const mockRow = row as MockRow | undefined;

  const listedIds = sorted.map((r) => r.entry.id).join(" ");
  useEffect(() => open.keepOnly(new Set([shown, ...listedIds.split(" ")])), [open, shown, listedIds]);

  // The row shown left the list (sent, closed, its folder deleted, or every report closed at once): the next one still
  // on the list, by the rows as they were (R21). With none left nothing changes, as the app closes the window
  const before = useRef<ReportRow[]>([]);
  useEffect(() => {
    if (mock) return;
    const listed = (rid: string) => entries.some((e) => e.id === rid);
    const gone = !listed(shown) && before.current.some((r) => r.entry.id === shown);
    const next = gone ? nextShown(before.current.filter((r) => r.entry.id === shown || listed(r.entry.id)), shown) : undefined;
    before.current = sortRows(realRows);
    if (next) {
      setShown(next);
      setListOpen(false);
    }
  }, [entries, realRows, shown, mock]);

  const newest = sorted[0]?.entry.id;
  useEffect(() => {
    if (empty && newest !== undefined) setShown(newest);
  }, [empty, newest]);
  const hadReports = useRef(false);
  if (entries.length > 0) hadReports.current = true;
  const allEnded = ON_ITS_OWN && !mock && !empty && entries.length === 0 && hadReports.current;
  useEffect(() => {
    if (!allEnded) return;
    const timer = setTimeout(() => setShown(NO_REPORT), EMPTY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [allEnded]);

  // The window's title follows the row shown
  useEffect(() => {
    const title = row
      ? `${row.name} — ${row.entry.title}`
      : empty
        ? APP_NAME
        : mock
        ? `${MOCK_ROWS[0].name} — ${mockLoaded(mock).entry.title}`
        : undefined;
    if (!title) return;
    document.title = title;
    if (inTauri()) void getCurrentWindow().setTitle(title).catch(() => {});
  }, [mock, row, empty]);

  const show = useCallback((next: string) => {
    setShown(next);
    setListOpen(false);
  }, []);

  // One question at a time (R24): while the report's own dialog or the window's is open, the list can't be pressed,
  // the closes do nothing, and a row asked for from the concierge waits until it closes
  const [reportAsking, setReportAsking] = useState(false);
  const [allAsk, setAllAsk] = useState<CloseAllCounts | null>(null);
  const [closingAll, setClosingAll] = useState(false);
  const dialogOpen = reportAsking || !!allAsk;
  const dialogOpenRef = useRef(dialogOpen);
  dialogOpenRef.current = dialogOpen;
  const pendingShow = useRef<string | null>(null);
  useEffect(() => {
    if (dialogOpen || !pendingShow.current) return;
    const next = pendingShow.current;
    pendingShow.current = null;
    if (sorted.some((r) => r.entry.id === next)) show(next);
  }, [dialogOpen, sorted, show]);

  // A click on another report's line in the concierge shows it here (reports.rs open_window)
  useEffect(() => {
    if (mock) return;
    const off = listenHere<string>("report-show", (e) => {
      if (dialogOpenRef.current) pendingShow.current = e.payload;
      else show(e.payload);
    });
    return () => void off.then((f) => f());
  }, [mock, show]);

  // What just ended, said for a few seconds over the next report: the window stayed, so the user sees it went (R21)
  const [ended, setEnded] = useState<(EndedNotice & { how: Ended["how"] }) | null>(null);
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(() => setEnded(null), ENDED_NOTICE_MS[ended.how]);
    return () => clearTimeout(timer);
  }, [ended]);
  const closedNotice = (how: Ended["how"], title: string) => ({
    ...endedNotice((t2) => t(ENDED_WORDS[how], t2), title, Date.now()),
    how,
  });

  // A report ended in this window. It names itself: the call that sent it may answer after the row has changed. The
  // real row leaves with the app's list (above); the mock's here, and only the row shown moves on to the next
  const onEnded = useCallback(
    ({ id: gone, how, title }: Ended) => {
      if (!mock) return setEnded(closedNotice(how, title));
      const next = gone === shown ? nextShown(sortRows(mockRowsNow), gone) : shown;
      setMockRows((now) => now.filter((r) => r.entry.id !== gone));
      if (!next) return console.info("[mock] window closed");
      setShown(next);
      setEnded(closedNotice(how, title));
    },
    [mock, mockRowsNow, shown],
  );
  // The mock's shot of that notice: the row shown ends as soon as the window opens (`mockEnd=sent|closed|askedToClose`)
  const endAtOnce = useRef(mockList?.end);
  useEffect(() => {
    const how = endAtOnce.current;
    endAtOnce.current = undefined;
    if (how && mockRow) onEnded({ id: mockRow.entry.id, how, title: mockRow.entry.title });
  }, [onEnded, mockRow]);

  const onDraft = useCallback(
    (draft: ReportDraft) => {
      if (mock) drafts.current.set(shown, draft);
    },
    [shown, mock],
  );
  const onWritten = useCallback((draft: boolean) => setSeen((now) => new Map(now).set(shown, draft)), [shown]);

  // A row's close button (R24): the report shown, or one with something written, is closed by its own page (which asks
  // first when something is written); one not shown with nothing written ends here, and the report shown stays as it is
  const [closeAsk, setCloseAsk] = useState<{ id: string; at: number } | null>(null);
  const [closing, setClosing] = useState<ReadonlySet<string>>(() => new Set());
  const closeRow = (rid: string) => {
    const r = sorted.find((x) => x.entry.id === rid);
    if (!r || dialogOpenRef.current || closing.has(rid)) return;
    const step = rowCloseStep({ shown: rid === shown, written: anyWritten(r.written) });
    if (step !== "endHere") {
      if (rid !== shown) show(rid);
      else if (step === "ask") setListOpen(false);
      return setCloseAsk({ id: rid, at: Date.now() });
    }
    if (mock) {
      console.info(`[mock] report closed ${rid}`);
      return onEnded({ id: rid, how: "closed", title: r.entry.title });
    }
    setClosing((now) => new Set(now).add(rid));
    const done = () =>
      setClosing((now) => {
        const left = new Set(now);
        left.delete(rid);
        return left;
      });
    invoke("reports_discard", { id: rid }).then(() => {
      done();
      setEnded(closedNotice("closed", r.entry.title));
    }, done);
  };

  // The window's close button and ⇧⌘W: every report, after asking, with one too (R24). The ids are counted now: a report
  // that comes while it asks is not ended
  const focusBeforeAll = useRef<Element | null>(null);
  const askCloseAll = () => {
    if (dialogOpenRef.current || !sorted.length) return;
    focusBeforeAll.current = document.activeElement;
    setListOpen(false);
    setAllAsk(closeAllCounts(sorted));
  };
  const askCloseAllRef = useRef(askCloseAll);
  askCloseAllRef.current = askCloseAll;
  useEffect(() => {
    if (mock) return;
    const off = listenHere("report-close-requested", () => askCloseAllRef.current());
    // Until this, Rust closes the window itself with every report left waiting (reports.rs `close_requested`)
    void off.then(() => invoke("reports_page_ready"));
    return () => void off.then((f) => f());
  }, [mock]);
  // Restore focus as inert comes off. Waiting until the next frame could override a click in another field.
  const returnFocus = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const back = returnFocus.current;
    returnFocus.current = null;
    if (back instanceof HTMLElement && back.isConnected && document.activeElement === document.body) {
      back.focus({ preventScroll: true });
    }
  }, [allAsk, listOpen]);
  const cancelAll = () => {
    returnFocus.current = focusBeforeAll.current;
    focusBeforeAll.current = null;
    setAllAsk(null);
  };
  const closeAll = async () => {
    if (!allAsk || closingAll) return;
    const { ids } = allAsk;
    setClosingAll(true);
    await open.saved(ids);
    if (mock) {
      setClosingAll(false);
      console.info(`[mock] close all ${ids.join(",")}`);
      const left = sortRows(mockRowsNow.filter((r) => !ids.includes(r.entry.id)));
      setMockRows(left);
      setAllAsk(null);
      if (!left.length) return console.info("[mock] window closed");
      return setShown(left[0].entry.id);
    }
    // The rows go with the app's list; one that came meanwhile stays, and the effect above shows it
    invoke("reports_discard_all", { ids }).then(
      () => {
        setClosingAll(false);
        setAllAsk(null);
      },
      () => setClosingAll(false),
    );
  };
  // The mock: a report comes while the window's dialog is open (`mockArrive=1`)
  const arrived = useRef(false);
  useEffect(() => {
    if (!mock || !mockList?.arrive || !allAsk || arrived.current) return;
    arrived.current = true;
    const timer = setTimeout(() => {
      const [own] = mockRows(["sample"]);
      const entry = { ...own.entry, id: "mock-came", title: MOCK_ROWS[3 % MOCK_ROWS.length].title, sentAt: Date.now() };
      setMockRows((now) => [{ ...own, entry, name: MOCK_ROWS[3 % MOCK_ROWS.length].name }, ...now]);
    }, MOCK_ARRIVE_MS);
    return () => clearTimeout(timer);
  }, [mock, mockList?.arrive, allAsk]);
  // The mock's shots of the dialogs: asked as soon as the window opens (`mockAsk=all|row`)
  const askAtOnce = useRef(mockList?.ask);
  useEffect(() => {
    const ask = askAtOnce.current;
    askAtOnce.current = undefined;
    if (ask === "all") askCloseAll();
    if (ask === "row") closeRow(shown);
  }, []);

  // The list over a narrow window: Esc closes it before anything in the report (the report's keys wait meanwhile), and
  // ⌘W and ⇧⌘W do what they do with it closed. Closed without choosing a row (×, Esc, the backdrop), the focus goes
  // back to the button that opened it
  const overlay = withList && !wide && listOpen;
  const openRef = useRef<HTMLButtonElement>(null);
  const closeList = useCallback(() => {
    returnFocus.current = openRef.current;
    setListOpen(false);
  }, []);
  useNoHistory();
  useReportKeysOver(
    overlay,
    (action) => action === "escape" || action === "close" || action === "closeAll",
    (action) => {
      if (action === "escape") return closeList();
      setListOpen(false);
      if (action === "close") closeRow(shown);
      else askCloseAll();
    },
  );

  // The answers to close requests, under the rows
  const { answers, press: pressAnswer } = useReportAnswers(ON_ITS_OWN, mock && (mockAnswers ?? []));
  const [answersSeen, setAnswersSeen] = useState<ReadonlySet<string>>(() => new Set());
  const onAnswersShown = useCallback(
    (lines: AnswerLine[]) => {
      setAnswersSeen((old) => new Set([...old, ...lines.map(answerMark)]));
      if (!mock) void invoke("reports_answers_seen", { answers: lines.map((l) => [l.key, l.changedAt]) }).catch(() => {});
    },
    [mock],
  );
  const answersCount = answers.filter(isAnswered).length;
  const answersUnseen = answers.some((l) => isAnswered(l) && !answersSeen.has(answerMark(l)));
  // With no report in a narrow window nothing else would show the answer it opened for
  useEffect(() => {
    if (empty && !wide && answersUnseen) setListOpen(true);
  }, [empty, wide, answersUnseen]);
  const openAppSettings = useCallback(
    (reports: boolean) => {
      if (mock) return console.info(`[mock] settings${reports ? " reports" : ""}`);
      void invoke("reports_open_settings", { reports }).catch(() => {});
    },
    [mock],
  );
  const notReady = useNotReady(empty, mock && (mockNotReady ?? null));
  // The report's page has these keys while there is one
  useReportKeysOver(
    empty && !overlay,
    (action) => action === "close" || action === "closeAll",
    () => {
      if (inTauri()) void getCurrentWindow().close().catch(() => {});
    },
  );

  // 「このセッションを開く」 (R22): the main window goes and answers with `report-went`. The state names its report, so
  // another row shown doesn't show it (the line compares the id)
  const [go, setGo] = useState<GoState>(null);
  const answered = useCallback((gid: string, level: GoLevel) => {
    setGo((now) => afterAnswer(now, gid, level));
  }, []);
  useEffect(() => {
    if (mock) return;
    const off = listenHere<{ id: string; level: GoLevel }>("report-went", (e) => answered(e.payload.id, e.payload.level));
    return () => void off.then((f) => f());
  }, [mock, answered]);
  const waitingFor = go?.level === "waiting" ? go.id : null;
  useEffect(() => {
    if (!waitingFor) return;
    // No answer: nothing done, so the button doesn't wait for ever
    const timer = setTimeout(() => setGo((now) => afterTimeLimit(now, waitingFor)), GO_ANSWER_MS);
    return () => clearTimeout(timer);
  }, [waitingFor, answered]);
  const resultShown = go && go.level !== "waiting" ? go : null;
  useEffect(() => {
    // The permission's line has what to do on it (「システム設定を開く」), so it stays until the next press
    if (!resultShown || resultShown.level === "permission") return;
    const timer = setTimeout(() => setGo((now) => (now === resultShown ? null : now)), WENT_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [resultShown]);
  const goTo = useCallback(
    (gid: string) => {
      setGo({ id: gid, level: "waiting" });
      if (mock) {
        console.info(`[mock] focus ${gid}`);
        const went = mockGo?.went ?? "pane";
        if (went !== "silent") setTimeout(() => answered(gid, went), MOCK_ANSWER_MS);
        return;
      }
      void invoke<boolean>("reports_go_to_session", { id: gid }).then(
        (sent) => sent || answered(gid, "none"),
        () => answered(gid, "none"),
      );
    },
    [mock, mockGo?.went, answered],
  );
  const openSettings = useCallback(() => {
    if (mock) {
      console.info("[mock] open the automation settings");
      return;
    }
    void invoke("reports_open_automation_settings").catch(() => {});
  }, [mock]);
  // The mock's shot of a press's result: pressed as soon as the window opens (`mockPress=1`)
  const pressAtOnce = useRef(!!mockGo?.press);
  useEffect(() => {
    if (!pressAtOnce.current || !row) return;
    pressAtOnce.current = false;
    if (row.entry.reach === "open") goTo(row.entry.id);
  }, [row, goTo]);

  // Every row of the mock's list ended: the window would close (Rust)
  if (mockList && !row) return <div className="report-window" />;
  const sessionLine = (inBar: boolean) =>
    row && (
      <ReportSessionLine
        id={row.entry.id}
        name={row.name}
        sentAt={row.entry.sentAt}
        reach={row.entry.reach}
        go={go}
        onGo={() => goTo(row.entry.id)}
        onOpenSettings={openSettings}
        inBar={inBar}
      />
    );
  const report = empty ? (
    <ReportEmpty notReady={notReady} onOpenReportsSettings={() => openAppSettings(true)} />
  ) : (
    <ReportApp
      key={shown}
      id={shown}
      mock={mockRow?.kind ?? mock}
      open={open}
      inWindow={{
        mockEntry: mockRow?.entry,
        mockDraft: mock ? drafts.current.get(shown) : undefined,
        onDraft,
        onWritten,
        failedDraft: failedDrafts.current.get(shown),
        onFailedDraft: (draft) => void (draft ? failedDrafts.current.set(shown, draft) : failedDrafts.current.delete(shown)),
        onEnded,
        othersLeft: sorted.length > 1,
        ended,
        scrollTop: scrolls.current.get(shown),
        onLeave: (top) => scrolls.current.set(shown, top),
        sessionLine: withList && !wide ? undefined : sessionLine(false),
        keysPaused: overlay || !!allAsk,
        onCloseAll: askCloseAll,
        closeAsk,
        onCloseAskDone: () => setCloseAsk(null),
        onAsking: setReportAsking,
        endingAll: closingAll,
      }}
    />
  );
  const list = (panel: boolean) => (
    <ReportList
      rows={sorted}
      shown={shown}
      onShow={show}
      onCloseRow={closeRow}
      closing={closing}
      focusShown={panel}
      onClose={panel ? closeList : undefined}
      held={dialogOpen}
      answers={ON_ITS_OWN && <ReportAnswers answers={answers} onPress={pressAnswer} onShown={onAnswersShown} />}
      foot={ON_ITS_OWN && <SettingsButton onOpen={() => openAppSettings(false)} />}
    />
  );
  return (
    <div className={`report-window${withList ? ` report-window-list${wide ? " wide" : " narrow"}` : ""}`}>
      {withList &&
        (wide ? (
          list(false)
        ) : (
          <div className="report-list-bar" inert={dialogOpen || undefined}>
            <button
              type="button"
              ref={openRef}
              className="report-list-open"
              aria-expanded={listOpen}
              onClick={() => setListOpen(true)}
            >
              <MdOutlineViewList aria-hidden />
              {answersCount > 0
                ? t("reportListOpenAnswers", [String(sorted.length), String(answersCount)])
                : t("reportListOpen", String(sorted.length))}
            </button>
            {sessionLine(true)}
          </div>
        ))}
      {withList && !wide && row && go?.id === row.entry.id && go.level === "permission" && (
        <PermissionBand onOpenSettings={openSettings} />
      )}
      <div className="report-window-report" inert={overlay || !!allAsk || undefined}>
        {report}
      </div>
      {overlay && (
        <div className="report-list-backdrop" onMouseDown={(e) => !dialogOpen && e.target === e.currentTarget && closeList()}>
          <div className="report-list-panel">{list(true)}</div>
        </div>
      )}
      {allAsk && (
        <ReportCloseAll counts={allAsk} busy={closingAll} onCancel={cancelAll} onCloseAll={() => void closeAll()} />
      )}
    </div>
  );
}
