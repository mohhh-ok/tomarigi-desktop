// The window's close dialog (docs/design/reports.md "Closing one report from its row, and every report from the window
// (R24)"): asks before every report in the window ends, with how many, and how many lose what is written in them
import { t } from "@/lib/i18n";
import type { CloseAllCounts } from "@/lib/report-list";
import { cycleFocus } from "./report-dialog";
import { useReportKeysOver } from "./use-report-keys";

export function ReportCloseAll({
  counts: { ids, written, entered, told },
  busy,
  onCancel,
  onCloseAll,
}: {
  counts: CloseAllCounts;
  busy: boolean;
  onCancel: () => void;
  onCloseAll: () => void;
}) {
  const count = ids.length;
  // Esc cancels; the window's other keys do nothing while it asks (⌘W and ⇧⌘W included, R24)
  useReportKeysOver(
    true,
    () => true,
    (action) => {
      if (action === "escape" && !busy) onCancel();
    },
  );
  return (
    <div className="report-dialog-backdrop report-close-all-backdrop">
      <div
        className="report-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="report-close-all-title"
        aria-describedby="report-close-all-detail"
        onKeyDown={cycleFocus}
      >
        <div className="report-dialog-text">
          <p id="report-close-all-title" className="report-dialog-title">
            {t("reportCloseAllAsk", String(count))}
          </p>
          <div id="report-close-all-detail">
            {written > 0 && <p className="report-dialog-detail">{t("reportCloseAllDetailWritten", String(written))}</p>}
            {entered && <p className="report-dialog-detail">{t("reportSecretCloseEntered")}</p>}
            {told.map((detail) => (
              <p key={detail} className="report-dialog-detail">
                {t(detail)}
              </p>
            ))}
          </div>
        </div>
        <div className="report-dialog-actions">
          <button type="button" className="report-secondary" disabled={busy} autoFocus onClick={onCancel}>
            {t("reportCloseAllCancel")}
          </button>
          <button type="button" className="report-primary report-close-all-do" disabled={busy} onClick={onCloseAll}>
            {/* Says what is lost when something written goes with them */}
            {t(written > 0 ? "reportCloseAllDoWritten" : "reportCloseAllDo")}
          </button>
        </div>
      </div>
    </div>
  );
}
