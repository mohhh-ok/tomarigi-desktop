// The reports waiting (docs/design/reports.md "The concierge's lines"), from the run handling them (reports.rs).
// Reads a new report's line aloud once
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AUTO_OPEN_WAIT_FOR_SESSIONS_MS,
  autoOpenChoices,
  reportOwner,
  reportWindowTitle,
  changedNames,
  type ReportEntry,
} from "@/lib/reports";
import { KEY_REPORTS_AUTO_OPEN, loadReportsAutoOpen } from "@/lib/settings-store";
import { onSettingsChanged } from "@/lib/settings-sync";
import type { SessionView } from "@/lib/sessions";
import { speakReportCame } from "@/lib/voice";
import { mockReports } from "./mock-reports";
import { READ_ALOUD_FRESH_MS, useAppList } from "./use-app-list";

export interface ReportsApi {
  reports: ReportEntry[];
  open: (report: ReportEntry) => void;
}

export function useReports(
  enabled: boolean,
  mock: number | undefined,
  sessions: SessionView[],
  voiceEnabledRef: { current: boolean },
  // The first scan of the sessions has ended, so the birds are known
  sessionsRead: boolean,
): ReportsApi {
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
    const now = Date.now();
    for (const r of reports) {
      if (r.withdrawn || seen.current.has(r.id)) continue;
      seen.current.add(r.id);
      if (mock === undefined && voiceEnabledRef.current && now - r.sentAt < READ_ALOUD_FRESH_MS) {
        speakReportCame(reportOwner(r, sessionsRef.current).name);
      }
    }
  }, [reports, mock, voiceEnabledRef]);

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

  // Every report's name as the concierge names it, for the report window's rows and title (R3, R21): sent again when a
  // bird is known later or a chick is told apart
  const names = useRef(new Map<string, string>());
  useEffect(() => {
    if (mock !== undefined) return;
    const changed = changedNames(names.current, reports, sessions);
    if (changed) void invoke("reports_set_names", { names: changed });
  }, [reports, sessions, mock]);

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
