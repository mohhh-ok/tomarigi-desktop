// All the reports and the close requests know of the rest of the app (docs/design/reports-app.md "The border on the
// page"): the sessions they come from, going to and closing a session's pane, and telling the user that something came.
// Nothing here or in the report code imports birds, the concierge or the sessions' scan (tests/report-border.test.ts)
import type { CloseRequestLine } from "./close-requests";
import type { FocusResult } from "./focus-result";

export type ReportAgent = "claude" | "codex";

/** An agent's session as the report command names it */
export interface AgentSession {
  agent: ReportAgent;
  sessionId: string;
}

/** A session whose process runs */
export interface ReportSession extends AgentSession {
  // The host's own id, only handed back to it (goToSession, canFocus)
  id: string;
  name: string;
  chicks: { id: string; name: string }[];
  // stopped: its turn has ended and it asks nothing
  state: "working" | "waiting" | "stopped";
  // Since its last write, as of the scan
  sinceMs: number;
  // As the host read it. Goes to the app whole, which closes a pane only while the file is as read
  // (close_requests_pane, reports_closable_seen). saidAt: the last write, the lines that only end a turn aside
  transcript?: { path: string; size: number; modified: number; saidAt: number; inputAt?: number; turnAt?: number };
  // When it last started on something, whoever or whatever started it; 0 when nothing was read
  startedAgainAt: number;
  // Where the app looks for its pane; undefined when the session isn't in a watched folder of its agent
  pane(): { root: string; jumpPid: number | null } | undefined;
  // Whether something it set going can still start its next turn
  wakePending(now: number): boolean;
}

export interface ReportHost {
  // One that ended isn't here
  sessions: ReportSession[];
  // The first scan of the sessions has ended, so a session not in `sessions` doesn't run
  sessionsRead: boolean;
  // A new value on each scan (sessions also changes between scans)
  poll: unknown;
  /** A Codex child thread's parent */
  parentOf(threadId: string): string | undefined;
  /** The sessions to look for in the watched folders from the next scan on, whether they run or not */
  askAbout(sessions: AgentSession[]): void;
  /** Whether the last scan found a session asked about */
  isWatched(session: AgentSession): boolean;
  canFocus(id: string): boolean;
  goToSession(id: string): Promise<FocusResult>;
  // Called once for each report and each answer that came just now; whether and how the user is told is the host's
  notice: {
    reportCame(name: string): void;
    closeAnswered(line: CloseRequestLine): void;
  };
}

// Something that came longer ago than this when first seen (one left from before a restart) isn't told
export const NOTICE_FRESH_MS = 60_000;

export function sessionOf<S extends AgentSession>(agent: ReportAgent, sessionId: string, sessions: readonly S[]): S | undefined {
  return sessions.find((s) => s.agent === agent && s.sessionId === sessionId);
}
