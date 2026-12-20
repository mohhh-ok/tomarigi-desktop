// The window's close dialog (docs/design/reports.md "Closing one report from its row, and every report from the window
// (R24)"): asks before every report in the window ends, with how many, and how many lose what is written in them
import { useEffect } from "react";
import { t } from "@/lib/i18n";
import { hostPlatform } from "@/lib/host-platform";
import { reportKey } from "@/lib/report-keys";
import { cycleFocus } from "./report-dialog";

export function ReportCloseAll({
  count,
  written,
  busy,
  onCancel,
  onCloseAll,
}: {
  count: number;
  written: number;
  busy: boolean;
  onCancel: () => void;
  onCloseAll: () => void;
}) {
  // Esc cancels; the window's other keys do nothing while it asks (⌘W and ⇧⌘W included, R24)
  useEffect(() => {
    const platform = hostPlatform(navigator);
    const onKey = (e: KeyboardEvent) => {
      const action = reportKey(e, platform);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (action === "escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, onCancel]);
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
            <p className="report-dialog-detail">{t(count === 1 ? "reportCloseAllDetailOne" : "reportCloseAllDetail")}</p>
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
