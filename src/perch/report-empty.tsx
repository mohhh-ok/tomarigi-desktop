// The report window with no report in it (docs/design/reports-app.md "The report window in Hatobumi"): how to ask for one,
// or what to do first while no agent sends its reports here
import { MdCheckCircle, MdContentCopy } from "react-icons/md";
import { copyText } from "@/lib/clipboard";
import { reportCopy, type ReportCopy } from "@/lib/copy-status";
import { t } from "@/lib/i18n";
import { splitAround } from "@/lib/message-mark";
import { notReadyLine, type NotReady } from "@/lib/report-skill";
import { Phrase } from "./phrase";
import { useCopyStatus } from "./use-copy-status";
import "./styles/report-empty.css";

const LINK = "\uE000";

function NotReadyYet({ row, onOpenReportsSettings }: { row: NotReady; onOpenReportsSettings: () => void }) {
  const [key, words, app] = notReadyLine(row) ?? [];
  return (
    <main className="report-empty">
      <div className="report-empty-body">
        <h1>
          <Phrase text={t("reportNotReadyHeading")} />
        </h1>
        {key && words && (
          <p>
            <Phrase text={t(key, [...(app === undefined ? [] : [app]), ...words.map((w) => t(w))])} />
          </p>
        )}
        <button type="button" className="report-empty-open" onClick={onOpenReportsSettings}>
          {t("reportNotReadyOpen")}
        </button>
      </div>
    </main>
  );
}

/** `notReady`: undefined until the app has said */
export function ReportEmpty({ notReady, onOpenReportsSettings }: { notReady: NotReady | null | undefined; onOpenReportsSettings: () => void }) {
  if (notReady === undefined) return <main className="report-empty" />;
  if (notReady) return <NotReadyYet row={notReady} onOpenReportsSettings={onOpenReportsSettings} />;
  return <HowToAsk onOpenReportsSettings={onOpenReportsSettings} />;
}

function HowToAsk({ onOpenReportsSettings }: { onOpenReportsSettings: () => void }) {
  const [copied, showCopied] = useCopyStatus<ReportCopy>();
  const request = t("reportEmptyRequest");
  const { before, after } = splitAround(t("reportEmptyNotComing", LINK), LINK);
  const copy = async (doc: Document) => {
    showCopied(...reportCopy(await copyText(request, doc)));
  };
  return (
    <main className="report-empty">
      <div className="report-empty-body">
        <h1>
          <Phrase text={t("reportEmptyHeading")} />
        </h1>
        <p>
          <Phrase text={t("reportEmptyHow")} />
        </p>
        <div className="report-empty-request">
          <span className="report-empty-words">
            <Phrase text={request} />
          </span>
          <button type="button" onClick={(e) => void copy(e.currentTarget.ownerDocument)}>
            {copied === "copied" ? <MdCheckCircle aria-hidden /> : <MdContentCopy aria-hidden />}
            {t(copied === "copied" ? "reportCopied" : "reportBoxCopy")}
          </button>
        </div>
        <p className="report-empty-failed" role="status">
          {copied === "failed" && t("reportBoxCopyFailed")}
        </p>
        <p className="report-empty-note">
          {before && <Phrase text={before} />}
          <button type="button" className="report-empty-link" onClick={onOpenReportsSettings}>
            {t("reportEmptySettings", t("reportsSettingsHeading"))}
          </button>
          {after && <Phrase text={after} />}
        </p>
      </div>
    </main>
  );
}
