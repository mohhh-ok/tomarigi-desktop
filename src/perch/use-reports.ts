// The reports waiting (docs/design/reports.md "The concierge's lines"), from the run handling them (reports.rs).
// Reads a new report's line aloud once
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listenAll } from "@/lib/window-events";
import {
  AUTO_OPEN_WAIT_FOR_SESSIONS_MS,
  autoOpenChoices,
  reportOwner,
  reportWindowTitle,
  staleTitles,
  type ReportEntry,
} from "@/lib/reports";
import { KEY_REPORTS_AUTO_OPEN, loadReportsAutoOpen } from "@/lib/settings-store";
import { onSettingsChanged } from "@/lib/settings-sync";
import type { SessionView } from "@/lib/sessions";
import { speakReportCame } from "@/lib/voice";
import { mockReports } from "./mock-reports";

// A report sent longer ago than this when first seen (one left from before a restart) isn't read aloud
const READ_ALOUD_FRESH_MS = 60_000;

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
  const [reports, setReports] = useState<ReportEntry[]>([]);
  const seen = useRef(new Set<string>());
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  useEffect(() => {
    if (!enabled) return;
    // The mock's reports are made again once its birds are there, so they come from them
    if (mock !== undefined) {
      setReports(mockReports(mock, sessionsRef.current));
      return;
    }
    let off: (() => void) | undefined;
    let stopped = false;
    void invoke<ReportEntry[]>("reports_list").then((list) => !stopped && setReports(list));
    void listenAll<ReportEntry[]>("reports-changed", (e) => setReports(e.payload)).then((unlisten) => {
      if (stopped) unlisten();
      else off = unlisten;
    });
    return () => {
      stopped = true;
      off?.();
    };
  }, [enabled, mock, mock === undefined ? 0 : sessions.length]);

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

  // The titles given to the windows opened this run, to name them again when their bird is known later (R3)
  const titles = useRef(new Map<string, string>());
  useEffect(() => {
    if (mock !== undefined) return;
    for (const [id, title] of staleTitles(titles.current, reports, sessions)) void invoke("reports_set_title", { id, title });
  }, [reports, sessions, mock]);

  const openReport = (report: ReportEntry, auto: boolean) => {
    if (mock !== undefined) {
      console.info(`[mock] report ${report.id}`);
      return;
    }
    const title = reportWindowTitle(report, sessionsRef.current);
    titles.current.set(report.id, title);
    void invoke("reports_open", { id: report.id, title, auto });
  };
  const open = (report: ReportEntry) => openReport(report, false);
  return { reports, open };
}
