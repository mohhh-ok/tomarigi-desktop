// Going to a report's session from the report window (docs/design/reports.md "Going to the session's pane (R22)"):
// the main window's side, which has the birds, and the report window's reading of the answer
import { reportReach, type ReportEntry } from "./reports";
import type { SessionView } from "./session-types";
import type { FocusResult } from "./terminal-focus";

export type GoLevel = FocusResult["level"];

/** The report window takes no answer within this as nothing done, so the button doesn't wait for ever */
export const GO_ANSWER_MS = 5_000;

export interface GoWays {
  // What a press on the bird does (recording the jump for the concierge)
  goToSession: (viewId: string) => Promise<FocusResult>;
  canFocus: (viewId: string) => boolean;
  // With no bird: the pane of the waiting command's terminal (reports_focus_waiter)
  focusWaiter: (id: string) => Promise<FocusResult>;
}

/** Goes to the report's session the way its row's reach says, and what it got */
export async function goToReport(
  report: ReportEntry | undefined,
  views: SessionView[],
  seenBird: ReadonlySet<string>,
  ways: GoWays,
): Promise<GoLevel> {
  if (!report) return "none";
  const { reach, viewId } = reportReach(report, views, ways.canFocus, seenBird);
  if (reach !== "open") return "none";
  const result = viewId ? await ways.goToSession(viewId) : await ways.focusWaiter(report.id);
  return result?.level ?? "none";
}

/** Where a press on the report window's button is: waiting for the answer, or what it got */
export type GoState = { id: string; level: GoLevel | "waiting" } | null;

/** The press's state after an answer: only an answer to the press waited for counts (another report's, or one after
 * the time limit, is dropped); reaching the pane leaves nothing to say */
export function afterAnswer(now: GoState, id: string, level: GoLevel): GoState {
  if (now?.id !== id || now.level !== "waiting") return now;
  return level === "pane" ? null : { id, level };
}

/** The line the report window shows after a press: nothing when the pane was reached */
export function wentLine(level: GoLevel): "reportWentApp" | "reportWentNone" | null {
  if (level === "pane") return null;
  return level === "app" ? "reportWentApp" : "reportWentNone";
}
