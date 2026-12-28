// Going to a report's session from the report window (docs/design/reports.md "Going to the session's pane (R22)"):
// the side of the page that has the sessions, and the report window's reading of the answer
import { reportReach, type ReportEntry } from "./reports";
import type { ReportHost, ReportSession } from "./report-host";
import type { FocusLevel, FocusResult } from "./focus-result";

export type GoLevel = FocusLevel;

/** The report window takes no answer within this as nothing done, so the button doesn't wait for ever */
export const GO_ANSWER_MS = 5_000;

/** How long the report window says what a press on a button that goes to a session got (R22) */
export const WENT_NOTICE_MS = 8_000;

export interface GoWays extends Pick<ReportHost, "goToSession" | "canFocus"> {
  // With no session known: the pane of the waiting command's terminal (reports_focus_waiter)
  focusWaiter: (id: string) => Promise<FocusResult>;
}

/** Goes to the report's session the way its row's reach says, and what it got */
export async function goToReport(
  report: ReportEntry | undefined,
  sessions: ReportSession[],
  seenBird: ReadonlySet<string>,
  ways: GoWays,
): Promise<GoLevel> {
  if (!report) return "none";
  const { reach, viewId } = reportReach(report, sessions, ways.canFocus, seenBird);
  if (reach !== "open") return "none";
  const result = viewId ? await ways.goToSession(viewId) : await ways.focusWaiter(report.id);
  return result?.level ?? "none";
}

/** Where a press on the report window's button is: waiting for the answer, or what it got. `timedOut`: the line says
 * nothing was done because no answer came in time, and the answer may still come (macOS asking for the permission to
 * control the terminal waits for the user; docs/design/jumping-to-terminal.md "Asking for that permission") */
export type GoState = { id: string; level: GoLevel | "waiting"; timedOut?: true } | null;

/** No answer within GO_ANSWER_MS: said as nothing done, until the answer comes */
export function afterTimeLimit(now: GoState, id: string): GoState {
  if (now?.id !== id || now.level !== "waiting") return now;
  return { id, level: "none", timedOut: true };
}

/** The press's state after an answer: only an answer to the press waited for counts (another report's, or one to a
 * press whose result was already said, is dropped); a late answer replaces the time limit's line; reaching the pane
 * leaves nothing to say */
export function afterAnswer(now: GoState, id: string, level: GoLevel): GoState {
  if (now?.id !== id || (now.level !== "waiting" && !now.timedOut)) return now;
  return level === "pane" ? null : { id, level };
}

/** The line the report window shows after a press: nothing when the pane was reached */
export function wentLine(level: GoLevel): "reportWentApp" | "reportWentNone" | "reportWentPermission" | null {
  switch (level) {
    case "pane":
      return null;
    case "app":
      return "reportWentApp";
    case "none":
      return "reportWentNone";
    case "permission":
      return "reportWentPermission";
    default:
      return level satisfies never;
  }
}
