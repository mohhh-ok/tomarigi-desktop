// The concierge's lines that reports have come (docs/design/reports.md "The concierge's lines"): one link per report,
// newest first, above the advice. The Garden shows 3 and 「ほか N 件」, which opens the Concierge tab; the tab shows all.
// Links take clicks at rest (fade-target) and don't let the click reach the concierge, which jumps to a pane
import type { KeyboardEvent, ReactNode } from "react";
import { MdDescription as ReportIcon } from "react-icons/md";
import { t } from "@/lib/i18n";
import { reportOwner, type ReportEntry } from "@/lib/reports";
import type { SessionView } from "@/lib/sessions";
import { PhraseAround } from "./phrase";

const NAME_MARK = "\u0000";

function Link({ onActivate, className, children }: { onActivate: () => void; className: string; children: ReactNode }) {
  return (
    <span
      role="link"
      tabIndex={0}
      className={`${className} fade-target`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onActivate();
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        onActivate();
      }}
    >
      {children}
    </span>
  );
}

export function ReportLines({
  reports,
  more,
  sessions,
  onOpen,
  onMore,
}: {
  reports: ReportEntry[];
  more: number;
  sessions: SessionView[];
  onOpen: (report: ReportEntry) => void;
  onMore?: () => void;
}) {
  if (reports.length === 0) return null;
  return (
    <span className="report-lines">
      {reports.map((r) => (
        <span key={r.id} className="report-line">
          <Link className="report-line-link" onActivate={() => onOpen(r)}>
            <ReportIcon className="report-line-icon" aria-hidden="true" />
            <span className="report-line-text">
              <PhraseAround text={t("reportCame", NAME_MARK)} mark={NAME_MARK} name={reportOwner(r, sessions).name} />
            </span>
          </Link>
        </span>
      ))}
      {more > 0 && onMore && (
        <span className="report-line">
          <Link className="report-line-more" onActivate={onMore}>
            {t("conciergeSummaryMore", String(more))}
          </Link>
        </span>
      )}
    </span>
  );
}
