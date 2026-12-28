// Both ends of the lines of the sessions asked whether they can be closed (lib/report-answers.ts): the page that has the
// sessions tells the app, and the report window shows what the app has
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { CloseRequestLine } from "@/lib/close-requests";
import { answerLines, type AnswerFailure, type AnswerLine, type AnswerPress } from "@/lib/report-answers";
import type { ReportHost } from "@/lib/report-host";
import { listenHere } from "@/lib/window-events";
import { useAppList } from "./use-app-list";

// As a report's (WENT_NOTICE_MS in report-window.tsx)
const FAILED_MS = 8_000;

/** The page with the sessions: tells the app at each scan and each change, and does what is pressed in the window */
export function useTellAnswers(lines: CloseRequestLine[], host: ReportHost) {
  const [failures, setFailures] = useState<ReadonlyMap<string, AnswerFailure>>(() => new Map());
  const now = useRef({ lines, host });
  now.current = { lines, host };
  const told = JSON.stringify(answerLines(lines, host.canFocus, failures));
  useEffect(() => {
    void invoke("reports_answers_set", { lines: JSON.parse(told) }).catch(() => {});
  }, [told, host.poll]);

  useEffect(() => {
    const fail = (key: string, failed?: AnswerFailure) =>
      setFailures((old) => {
        const next = new Map(old);
        if (failed) next.set(key, failed);
        else next.delete(key);
        return next;
      });
    const off = listenHere<[key: string, press: AnswerPress]>("report-answer-press", ({ payload: [key, press] }) => {
      const line = now.current.lines.find((l) => l.key === key);
      if (!line) return;
      fail(key);
      if (press === "close") return void line.closePane?.();
      if (line.viewId === undefined) return;
      void now.current.host.goToSession(line.viewId).then(({ level }) => {
        void invoke("log", { line: `[close-requests] page: went to ${key}: ${level}` }).catch(() => {});
        if (level === "pane") return;
        fail(key, level);
        // The permission's says what to do, so it stays until the next press
        if (level !== "permission") setTimeout(() => fail(key), FAILED_MS);
      });
    });
    return () => void off.then((f) => f());
  }, []);
}

export interface AnswersApi {
  answers: AnswerLine[];
  press: (line: AnswerLine, press: AnswerPress) => void;
}

/** The report window's side. `mock`: the lines to show in place of the app's, which a press only logs or takes away */
export function useReportAnswers(enabled: boolean, mock?: AnswerLine[]): AnswersApi {
  const listed = useAppList<AnswerLine>("reports_answers", "reports-answers-changed", enabled && !mock, undefined, "");
  const [mocked, setMocked] = useState(mock);
  const press = useCallback(
    (line: AnswerLine, what: AnswerPress) => {
      if (!mock) return void invoke("reports_answer_press", { key: line.key, what }).catch(() => {});
      console.info(`[mock] answer ${what} ${line.key}`);
      if (what !== "go") setMocked((old) => old?.filter((l) => l.key !== line.key));
    },
    [mock],
  );
  return { answers: mocked ?? listed, press };
}
