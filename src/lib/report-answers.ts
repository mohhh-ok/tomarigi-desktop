// The sessions asked whether they can be closed, in the report window of the app without the concierge
// (docs/design/reports-app.md "The report window in Hatobumi"): the lines as the page with the sessions gives them to the app
import { type CloseRequestLine, type CloseRequestState } from "./close-requests";
import { t } from "./i18n";
import { wentLine, type GoLevel } from "./report-go";
import type { ReportHost } from "./report-host";

/** As the app keeps it (hatobumi/answers.rs) */
export interface AnswerLine {
  key: string;
  state: CloseRequestState;
  name: string;
  reason?: string;
  changedAt: number;
  canGo: boolean;
  canClose: boolean;
  // What the last press got when it didn't do what it says
  failed?: AnswerFailure;
}

export type AnswerFailure = "close" | Exclude<GoLevel, "pane">;
export type AnswerPress = "go" | "close" | "away";

export function answerLines(
  lines: readonly CloseRequestLine[],
  canFocus: ReportHost["canFocus"],
  failures: ReadonlyMap<string, AnswerFailure>,
): AnswerLine[] {
  return lines.map((l) => {
    const failed = l.closeFailed ? "close" : failures.get(l.key);
    return {
      key: l.key,
      state: l.state,
      name: l.name,
      ...(l.reason !== undefined && { reason: l.reason }),
      changedAt: l.changedAt,
      canGo: l.viewId !== undefined && canFocus(l.viewId),
      canClose: l.closePane !== undefined,
      ...(failed && { failed }),
    };
  });
}

export function answerText(line: Pick<AnswerLine, "state" | "reason">): string {
  switch (line.state) {
    case "checking":
      return t("reportAnswerChecking");
    case "closable":
      return t("reportAnswerClosable");
    case "not-yet":
      return t("reportAnswerNotYet", line.reason ?? "");
    case "no-answer":
      return t("reportAnswerNone");
  }
}

export function failureText(failed: AnswerFailure): string {
  if (failed === "close") return t("reportAnswerCloseFailed");
  return t(wentLine(failed) ?? "reportWentNone");
}

/** An answer as the app knows it was on screen by */
export const answerMark = (l: AnswerLine) => `${l.key} ${l.changedAt}`;

/** Still being checked is no answer: nothing marks it, and the window doesn't open for it */
export const answered = (l: AnswerLine) => l.state !== "checking";
