// The reports waiting (docs/design/reports.md "The concierge's lines"), from the run handling them (reports.rs).
// Tells of a new report once
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AUTO_OPEN_WAIT_FOR_SESSIONS_MS,
  autoOpenChoices,
  reportOwner,
  reportWindowTitle,
  changedOwners,
  reportReach,
  reportsToNotice,
  type ReportEntry,
} from "@/lib/reports";
import { goToReport } from "@/lib/report-go";
import { changedSeen, closableSeen } from "@/lib/report-closable";
import type { FocusResult } from "@/lib/focus-result";
import type { ReportHost, ReportSession } from "@/lib/report-host";
import { listenHere } from "@/lib/window-events";
import { KEY_REPORTS_AUTO_OPEN, loadReportsAutoOpen } from "@/lib/report-auto-open";
import { onSettingsChanged } from "@/lib/settings-sync";
import { mockReports } from "./mock-reports";
import { useAppList } from "./use-app-list";

export interface ReportsApi {
  reports: ReportEntry[];
  open: (report: ReportEntry) => void;
}

export function useReports(enabled: boolean, mock: number | undefined, host: ReportHost): ReportsApi {
  const { sessions, sessionsRead, poll } = host;
  const hostRef = useRef(host);
  hostRef.current = host;
  const seen = useRef(new Set<string>());
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  // The mock's reports are made again once its birds are there, so they come from them
  const reports = useAppList<ReportEntry>(
    "reports_list",
    "reports-changed",
    enabled,
    mock === undefined ? undefined : () => mockReports(mock, sessionsRef.current),
    `${mock}:${sessions.length}`,
  );

  useEffect(() => {
    for (const r of reportsToNotice(seen.current, reports, Date.now())) {
      if (mock === undefined) hostRef.current.notice.reportCame(reportOwner(r, sessionsRef.current).name);
    }
  }, [reports, mock]);

  // R17: null until the setting is read, so the first list (at launch) is judged with it
  const [autoOpen, setAutoOpen] = useState<boolean | null>(null);
  const tried = useRef(new Set<string>());
  useEffect(() => {
    if (!enabled || mock !== undefined) return;
    const load = () => void loadReportsAutoOpen().then(setAutoOpen, () => setAutoOpen(false));
    load();
    return onSettingsChanged([KEY_REPORTS_AUTO_OPEN], load);
  }, [enabled, mock]);

  // At launch the birds come with the first scan, which can take a while: until then, or the wait's end, nothing opens
  const [waitedForSessions, setWaitedForSessions] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaitedForSessions(true), AUTO_OPEN_WAIT_FOR_SESSIONS_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (autoOpen === null || mock !== undefined || !(sessionsRead || waitedForSessions)) return;
    for (const { id, open, why } of autoOpenChoices(reports, tried.current, autoOpen)) {
      void invoke("log", { line: `[reports] page: ${id} ${why}` }).catch(() => {});
      const report = open ? reports.find((r) => r.id === id) : undefined;
      if (report) openReport(report, true);
    }
  }, [reports, autoOpen, mock, sessionsRead, waitedForSessions]);

  // Every report's name as the concierge names it, for the report window's rows and title (R3, R21), and whether its
  // session can be gone to (R22): sent again when a bird is known later or goes, or a chick is told apart
  const owners = useRef(new Map<string, string>());
  const seenBird = useRef(new Set<string>());
  useEffect(() => {
    if (mock !== undefined) return;
    for (const r of reports) if (reportOwner(r, sessions).viewId) seenBird.current.add(r.id);
    const reachOf = (r: ReportEntry, among: ReportSession[]) => reportReach(r, among, hostRef.current.canFocus, seenBird.current).reach;
    const changed = changedOwners(owners.current, reports, sessions, reachOf);
    if (changed) void invoke("reports_set_owners", { owners: changed });
  }, [reports, sessions, mock, host.canFocus]);

  // What the birds say of the sessions that can already be closed. Not before the birds are known: no bird means that
  // the session can only be closed by hand
  const seenSent = useRef(new Map<string, string>());
  useEffect(() => {
    if (mock !== undefined || !sessionsRead) return;
    const now = Date.now();
    const seen = changedSeen(seenSent.current, reports, (r) => closableSeen(r, sessions, now, hostRef.current.parentOf));
    if (seen) void invoke("reports_closable_seen", { seen });
  }, [reports, sessions, sessionsRead, poll, mock]);

  // The report window's 「このセッションを開く」 (R22): go as from the bird and tell it what was got
  const reportsRef = useRef(reports);
  reportsRef.current = reports;
  useEffect(() => {
    if (!enabled || mock !== undefined) return;
    const off = listenHere<string>("report-go", (e) => {
      const id = e.payload;
      const report = reportsRef.current.find((r) => r.id === id);
      const ways = {
        goToSession: hostRef.current.goToSession,
        canFocus: hostRef.current.canFocus,
        focusWaiter: (rid: string) => invoke<FocusResult>("reports_focus_waiter", { id: rid }),
      };
      void goToReport(report, sessionsRef.current, seenBird.current, ways)
        .catch(() => "none" as const)
        .then((level) => {
          void invoke("log", { line: `[reports] page: ${id} went to its session: ${level}` }).catch(() => {});
          return invoke("reports_went", { id, level });
        })
        .catch(() => {});
    });
    return () => void off.then((f) => f());
  }, [enabled, mock]);

  const openReport = (report: ReportEntry, auto: boolean) => {
    if (mock !== undefined) {
      console.info(`[mock] report ${report.id}`);
      return;
    }
    // The title the window is built with, until its page has the list and titles it from the row shown
    const title = reportWindowTitle(report, sessionsRef.current);
    void invoke("reports_open", { id: report.id, title, auto });
  };
  const open = (report: ReportEntry) => openReport(report, false);
  return { reports, open };
}
