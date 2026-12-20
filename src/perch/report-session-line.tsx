// The line above the report saying whose it is, with 「このセッションを開く」 (docs/design/reports.md "Going to the
// session's pane (R22)"). From 960 px it is the report's first line; under it, it sits in the bar that opens the list
import { useId } from "react";
import { MdOpenInNew } from "react-icons/md";
import { t, uiLanguage } from "@/lib/i18n";
import { rowTime, rowTimeFull } from "@/lib/report-list";
import { splitAround, type ReportReach } from "@/lib/reports";
import { wentLine, type GoState } from "@/lib/report-go";
import { Phrase } from "./phrase";
import "./styles/report-session-line.css";

const NAME = "\uE000";

export function ReportSessionLine({
  id,
  name,
  sentAt,
  reach,
  go,
  onGo,
  onOpenSettings,
  inBar,
}: {
  id: string;
  name: string;
  sentAt: number;
  reach: ReportReach | undefined;
  go: GoState;
  onGo: () => void;
  // 「設定を開く」 when macOS refused the control of the terminal app
  onOpenSettings: () => void;
  inBar?: boolean;
}) {
  const noteId = useId();
  const locale = uiLanguage();
  const ours = go?.id === id ? go.level : null;
  const waiting = ours === "waiting";
  const result = ours && ours !== "waiting" ? wentLine(ours) : null;
  const reason = reach === "ended" ? "reportSessionEnded" : reach === "unknown" ? "reportSessionUnknown" : null;
  const can = reach === "open" && !waiting;
  // The result of a press is said over the reason: it is newer
  const note = result ?? reason;
  const [before, after] = splitAround(t("reportSessionFrom", [NAME, rowTime(sentAt, Date.now(), locale)]), NAME);
  return (
    <div className={`report-session-line${inBar ? " in-bar" : ""}`}>
      <span className="report-session-from" title={`${name} · ${rowTimeFull(sentAt, locale)}`}>
        {before && <span className="report-session-fixed">{before}</span>}
        <span className="report-session-name">{name}</span>
        {after && <span className="report-session-fixed">{after}</span>}
      </span>
      <span className={`report-session-note${result ? " result" : ""}`} id={noteId} role="status">
        {note ? <Phrase text={t(note)} /> : ""}
      </span>
      {result === "reportWentPermission" && (
        <button type="button" className="report-session-settings" onClick={onOpenSettings}>
          {t("reportOpenSettings")}
        </button>
      )}
      <button
        type="button"
        className="report-session-open"
        disabled={!can}
        aria-describedby={note ? noteId : undefined}
        onClick={onGo}
        aria-label={t("reportOpenSession")}
        title={t("reportOpenSession")}
      >
        <MdOpenInNew aria-hidden />
        <span className="report-session-open-words">{t("reportOpenSession")}</span>
      </button>
    </div>
  );
}
