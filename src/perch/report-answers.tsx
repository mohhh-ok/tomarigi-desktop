// What the report window has under its list in the app without the concierge (docs/design/reports-app.md "The report window
// in Hatobumi"): the sessions asked whether they can be closed, and "Settings"
import { useEffect, useRef } from "react";
import type { IconType } from "react-icons";
import { MdCheckCircle, MdHelpOutline, MdHourglassEmpty, MdPending, MdSettings } from "react-icons/md";
import { t, uiLanguage } from "@/lib/i18n";
import type { CloseRequestState } from "@/lib/close-requests";
import { answered, answerMark, answerText, failureText, type AnswerLine, type AnswerPress } from "@/lib/report-answers";
import { rowTime, rowTimeFull } from "@/lib/report-list";
import { Phrase } from "./phrase";
import "./styles/report-answers.css";

const ICONS: Record<CloseRequestState, IconType> = {
  closable: MdCheckCircle,
  "not-yet": MdPending,
  "no-answer": MdHelpOutline,
  checking: MdHourglassEmpty,
};

function Answer({ line, onPress }: { line: AnswerLine; onPress: (press: AnswerPress) => void }) {
  const locale = uiLanguage();
  const Icon = ICONS[line.state];
  return (
    <li className="report-answer" data-state={line.state} data-mark={answerMark(line)} aria-label={line.name}>
      <Icon className="report-answer-icon" aria-hidden />
      <div className="report-list-top">
        <span className="report-list-name" title={line.name}>{line.name}</span>
        <time className="report-list-time" dateTime={new Date(line.changedAt).toISOString()} title={rowTimeFull(line.changedAt, locale)}>
          {rowTime(line.changedAt, Date.now(), locale)}
        </time>
      </div>
      <p className="report-answer-text">
        <Phrase text={answerText(line)} />
      </p>
      {line.state === "closable" && !line.canClose && (
        <p className="report-answer-yourself">
          <Phrase text={t("reportAnswerCloseYourself")} />
        </p>
      )}
      <div className="report-answer-buttons">
        {line.canGo && (
          <button type="button" onClick={() => onPress("go")}>
            {t("reportAnswerGo")}
          </button>
        )}
        {line.canClose && (
          <button type="button" onClick={() => onPress("close")}>
            {t("reportAnswerClose")}
          </button>
        )}
        <button type="button" className="report-answer-dismiss" title={t("reportAnswerTakeAway")} onClick={() => onPress("away")}>
          {t("reportAnswerDismiss")}
        </button>
      </div>
      <p className="report-answer-failed" role="status">
        {line.failed && <Phrase text={failureText(line.failed)} />}
      </p>
    </li>
  );
}

export function ReportAnswers({
  answers,
  onPress,
  onShown,
}: {
  answers: AnswerLine[];
  onPress: (line: AnswerLine, press: AnswerPress) => void;
  // Called with the answers that came on screen: the app takes their mark off its icon
  onShown: (lines: AnswerLine[]) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ul = listRef.current;
    const now = answers.filter(answered);
    const before = known.current;
    known.current = new Set(now.map(answerMark));
    if (!ul || now.length === 0) return;
    const rows = [...ul.querySelectorAll<HTMLElement>("[data-mark]")];
    const added = now.find((l) => !before?.has(answerMark(l)));
    // Many reports can leave it below the list's end. Not moved under the pointer or the keys
    const inUse = before !== null && !!ul.closest(".report-list")?.matches(":hover, :focus-within");
    if (added && !inUse) rows.find((r) => r.dataset.mark === answerMark(added))?.scrollIntoView({ block: "nearest" });
    const observer = new IntersectionObserver(
      (entries) => {
        const marks = new Set(entries.filter((e) => e.isIntersecting).map((e) => (e.target as HTMLElement).dataset.mark));
        const shown = now.filter((l) => marks.has(answerMark(l)));
        if (shown.length) onShown(shown);
      },
      { threshold: 0.5 },
    );
    for (const row of rows) observer.observe(row);
    return () => observer.disconnect();
  }, [answers, onShown]);
  if (answers.length === 0) return null;
  return (
    <section className="report-answers" aria-labelledby="report-answers-heading">
      <h2 className="report-list-heading" id="report-answers-heading">
        <Phrase text={t("reportAnswersHeading")} />
      </h2>
      <ul ref={listRef}>
        {answers.map((l) => (
          <Answer key={l.key} line={l} onPress={(press) => onPress(l, press)} />
        ))}
      </ul>
    </section>
  );
}

export function SettingsButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="report-list-settings" onClick={onOpen}>
      <MdSettings aria-hidden />
      {t("tabSettingsLabel")}
    </button>
  );
}
