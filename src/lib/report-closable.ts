// Reports whose session said that it can already be closed (docs/design/close-requests.md "Reports from a session that
// can already be closed"): what only the page knows of such a session, for the app (report_closable.rs) to judge with
import { startedAgainAt } from "./close-requests";
import { codexDirOf, configDirOf, jumpPidOf } from "./session-liveness";
import { pendingWakeOf } from "./session-wake";
import { wakeCache } from "./session-store";
import { viewOfSession } from "./session-of-view";
import type { SessionView } from "./session-types";
import type { RootEntry } from "./settings-store";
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

/** What the session's bird says; null with no bird in a watched folder, when the session can only be closed by hand */
export function closableSeen(
  report: ReportEntry,
  views: SessionView[],
  roots: readonly RootEntry[],
  now: number,
  parentOf: (threadId: string) => string | undefined,
): ClosableSeen | null {
  const view = viewOfSession(report.agent, report.sessionId, views);
  const root = view && roots.find((r) => r.id === view.id.split("/")[0]);
  if (!view?.transcript || !root || root.kind !== report.agent) return null;
  const { path, size, modified, saidAt } = view.transcript;
  const codex = report.agent === "codex";
  return {
    root: codex ? codexDirOf(root) : configDirOf(root),
    path,
    size,
    modified,
    jumpPid: codex ? (jumpPidOf(view.id) ?? null) : null,
    startedAgainAt: startedAgainAt(view),
    saidAt,
    wakePending: pendingWakeOf(wakeCache.get(view.id) ?? new Map(), now),
    codexChild: codex && parentOf(report.sessionId) !== undefined,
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
