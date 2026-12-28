// Reports whose session said that it can already be closed (docs/design/close-requests.md "Reports from a session that
// can already be closed"): what only the page knows of such a session, for the app (report_closable.rs) to judge with
import { sessionOf, type ReportSession } from "./report-host";
import type { ReportEntry } from "./reports";

/** report_closable.rs `Seen` */
export interface ClosableSeen {
  root: string;
  path: string;
  size: number;
  modified: number;
  jumpPid: number | null;
  startedAgainAt: number;
  saidAt: number;
  wakePending: boolean;
  codexChild: boolean;
}

/** What is known of the session; null with none running in a watched folder, when it can only be closed by hand */
export function closableSeen(
  report: ReportEntry,
  sessions: ReportSession[],
  now: number,
  parentOf: (threadId: string) => string | undefined,
): ClosableSeen | null {
  const session = sessionOf(report.agent, report.sessionId, sessions);
  const source = session?.pane();
  if (!session?.transcript || !source) return null;
  const { path, size, modified, saidAt } = session.transcript;
  return {
    ...source,
    path,
    size,
    modified,
    startedAgainAt: session.startedAgainAt,
    saidAt,
    wakePending: session.wakePending(now),
    codexChild: report.agent === "codex" && parentOf(report.sessionId) !== undefined,
  };
}

/** What changed since it was last sent, by report, or null when nothing did. `sent` is updated, and loses the reports
 * that left the list */
export function changedSeen(
  sent: Map<string, string>,
  reports: readonly ReportEntry[],
  seenOf: (report: ReportEntry) => ClosableSeen | null,
): Record<string, ClosableSeen | null> | null {
  const flagged = reports.filter((r) => r.flagged && !r.withdrawn);
  const ids = new Set(flagged.map((r) => r.id));
  for (const id of [...sent.keys()]) if (!ids.has(id)) sent.delete(id);
  const changed: Record<string, ClosableSeen | null> = {};
  for (const r of flagged) {
    const seen = seenOf(r);
    const key = JSON.stringify(seen);
    if (sent.get(r.id) === key) continue;
    sent.set(r.id, key);
    changed[r.id] = seen;
  }
  return Object.keys(changed).length > 0 ? changed : null;
}
