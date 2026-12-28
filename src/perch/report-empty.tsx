// The report window with no report in it (docs/design/reports-app.md "The report window in Hatobumi"): how to ask for one
import { MdCheckCircle, MdContentCopy } from "react-icons/md";
import { copyText } from "@/lib/clipboard";
import { reportCopy, type ReportCopy } from "@/lib/copy-status";
import { t } from "@/lib/i18n";
import { splitAround } from "@/lib/message-mark";
import { Phrase } from "./phrase";
import { useCopyStatus } from "./use-copy-status";
import "./styles/report-empty.css";

const LINK = "\uE000";

export function ReportEmpty({ onOpenReportsSettings }: { onOpenReportsSettings: () => void }) {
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
