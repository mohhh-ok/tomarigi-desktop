// The reports waiting (docs/design/reports.md "The concierge's lines"), from the dev run handling them (reports.rs).
// Only run behind REPORTS_ENABLED. Links the skill into the Claude Code roots the app watches, and reads a new report's
// line aloud once
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { reportOwner, type ReportEntry } from "@/lib/reports";
import type { RootEntry } from "@/lib/settings-store";
import type { SessionView } from "@/lib/sessions";
import { speakReportCame } from "@/lib/voice";
import { mockReports } from "./mock-reports";

// A report sent longer ago than this when first seen (one left from before a restart) isn't read aloud
const READ_ALOUD_FRESH_MS = 60_000;

export interface ReportsApi {
  reports: ReportEntry[];
  open: (report: ReportEntry) => void;
}

/** The Claude Code config folder of a watched folder (`~/.claude/projects` → `~/.claude`) */
export function claudeConfigDir(root: Pick<RootEntry, "kind" | "path">): string | undefined {
  if (root.kind !== "claude") return undefined;
  const m = /^(.*?)[\\/]+projects[\\/]*$/.exec(root.path);
  return m?.[1];
}

export function useReports(
  enabled: boolean,
  mock: number | undefined,
  roots: RootEntry[],
  sessions: SessionView[],
  voiceEnabledRef: { current: boolean },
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
    void listen<ReportEntry[]>("reports-changed", (e) => setReports(e.payload)).then((unlisten) => {
      if (stopped) unlisten();
      else off = unlisten;
    });
    return () => {
      stopped = true;
      off?.();
    };
  }, [enabled, mock, mock === undefined ? 0 : sessions.length]);

  const claudeDirs = roots.map(claudeConfigDir).filter((d): d is string => d !== undefined);
  const claudeKey = claudeDirs.join("\n");
  useEffect(() => {
    if (!enabled || mock !== undefined) return;
    void invoke("reports_link_skill", { claudeRoots: claudeKey ? claudeKey.split("\n") : [] });
  }, [enabled, mock, claudeKey]);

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

  const open = (report: ReportEntry) => {
    const name = reportOwner(report, sessionsRef.current).name;
    if (mock !== undefined) {
      console.info(`[mock] report ${report.id}`);
      return;
    }
    void invoke("reports_open", { id: report.id, title: `${name} — ${report.title}` });
  };
  return { reports, open };
}
