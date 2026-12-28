// What the report window has under its list in the app without the concierge (docs/design/reports-app.md "The report window
// in Hatobumi"): the sessions asked whether they can be closed, and "Settings"
import { useEffect } from "react";
import { MdClose, MdSettings } from "react-icons/md";
import { t, uiLanguage } from "@/lib/i18n";
import { answered, answerText, failureText, type AnswerLine, type AnswerPress } from "@/lib/report-answers";
import { rowTime, rowTimeFull } from "@/lib/report-list";
import { Phrase } from "./phrase";
import "./styles/report-answers.css";

function Answer({ line, onPress }: { line: AnswerLine; onPress: (press: AnswerPress) => void }) {
  const locale = uiLanguage();
  return (
    <li className="report-answer" data-state={line.state} aria-label={line.name}>
      <div className="report-list-top">
        <span className="report-list-name" title={line.name}>{line.name}</span>
        <time className="report-list-time" dateTime={new Date(line.changedAt).toISOString()} title={rowTimeFull(line.changedAt, locale)}>
          {rowTime(line.changedAt, Date.now(), locale)}
        </time>
      </div>
      <button
        type="button"
        className="report-list-row-close"
        aria-label={t("reportAnswerTakeAway")}
        title={t("reportAnswerTakeAway")}
        onClick={() => onPress("away")}
      >
        <MdClose aria-hidden />
      </button>
      <p className="report-answer-text">
        <Phrase text={answerText(line)} />
      </p>
      {(line.canGo || line.canClose) && (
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
        </div>
      )}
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
  onOpenSettings,
}: {
  answers: AnswerLine[];
  onPress: (line: AnswerLine, press: AnswerPress) => void;
  // Called with the answers on screen: the app takes their mark off its icon
  onShown: (lines: AnswerLine[]) => void;
  onOpenSettings: () => void;
}) {
  useEffect(() => {
    const shown = answers.filter(answered);
    if (shown.length) onShown(shown);
  }, [answers, onShown]);
  return (
    <>
      {answers.length > 0 && (
        <section className="report-answers" aria-labelledby="report-answers-heading">
          <h2 className="report-list-heading" id="report-answers-heading">
            <Phrase text={t("reportAnswersHeading")} />
          </h2>
          <ul>
            {answers.map((l) => (
              <Answer key={l.key} line={l} onPress={(press) => onPress(l, press)} />
            ))}
          </ul>
        </section>
      )}
      <button type="button" className="report-list-settings" onClick={onOpenSettings}>
        <MdSettings aria-hidden />
        {t("tabSettingsLabel")}
      </button>
    </>
  );
}
