// The concierge's lines that reports have come (docs/design/reports.md "The concierge's lines"): one link per report,
// newest first, above the advice. The Garden shows 3 and 「ほか N 件」, which opens the Concierge tab; the tab shows all.
// Links take clicks at rest (fade-target) and don't let the click reach the concierge, which jumps to a pane
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { MdDescription as ReportIcon, MdLogout as CloseIcon } from "react-icons/md";
import { closeRequestText, type CloseRequestLine } from "@/lib/close-requests";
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

// The close request lines (docs/design/close-requests.md "The lines"): above the report lines; a click jumps to the
// deciding session's pane as its bird's does. A line whose bird can't be jumped to is text, not a link
function ClosePane({ close }: { close: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        className="close-pane fade-target"
        disabled={busy}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onClick={async (e) => {
          e.stopPropagation();
          setBusy(true);
          setFailed(!(await close()));
          setBusy(false);
        }}
      >{t("reportClosePane")}</button>
      {failed && <span role="status"> {t("reportClosePaneFailed")}</span>}
    </>
  );
}

function CloseRequestLines({
  lines,
  onJump,
  canJump,
}: {
  lines: CloseRequestLine[];
  onJump?: (viewId: string) => void;
  canJump?: (viewId: string) => boolean;
}) {
  return lines.map((l) => {
    const viewId = l.viewId;
    const jumps = viewId !== undefined && onJump !== undefined && (canJump?.(viewId) ?? false);
    const body = (
      <>
        <CloseIcon className="report-line-icon" aria-hidden="true" />
        <span className="report-line-text">
          <PhraseAround text={closeRequestText(l, NAME_MARK, jumps)} mark={NAME_MARK} name={l.name} />
        </span>
      </>
    );
    return (
      <span key={l.key} className="report-line close-request-line" data-state={l.state}>
        {l.closePane ? (
          <>
            <span className="report-line-link report-line-plain">{body}</span>
            <span className="pane-actions">
              {jumps && (
                <Link className="report-line-link" onActivate={() => onJump(viewId)}>
                  <span className="report-line-text">{t("reportGoToPane")}</span>
                </Link>
              )}
              <ClosePane key={l.changedAt} close={l.closePane} />
            </span>
          </>
        ) : jumps ? (
          <Link className="report-line-link" onActivate={() => onJump(viewId)}>
            {body}
          </Link>
        ) : (
          <span className="report-line-link report-line-plain">{body}</span>
        )}
      </span>
    );
  });
}

export function ReportLines({
  reports,
  closeLines = [],
  more,
  sessions,
  onOpen,
  onMore,
  onJump,
  canJump,
}: {
  reports: ReportEntry[];
  closeLines?: CloseRequestLine[];
  more: number;
  sessions: SessionView[];
  onOpen: (report: ReportEntry) => void;
  onMore?: () => void;
  onJump?: (viewId: string) => void;
  canJump?: (viewId: string) => boolean;
}) {
  if (reports.length === 0 && closeLines.length === 0) return null;
  return (
    <span className="report-lines">
      <CloseRequestLines lines={closeLines} onJump={onJump} canJump={canJump} />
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
