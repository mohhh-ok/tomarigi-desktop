// The list of reports at the report window's left, or over it in a narrow window (docs/design/reports.md "One window
// for every report (R21)")
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MdClose, MdOutlineEditNote, MdOutlineHourglassDisabled } from "react-icons/md";
import { t, uiLanguage } from "@/lib/i18n";
import { isUnsent, rowTime, rowTimeFull, shortTitle, type ReportRow } from "@/lib/report-list";
import { Phrase } from "./phrase";

export function ReportList({
  rows,
  shown,
  onShow,
  onCloseRow,
  closing,
  focusShown,
  onClose,
  held,
  answers,
  foot,
}: {
  // A dialog is open in the window: the rows and their close buttons can't be pressed or reached meanwhile (R24)
  held?: boolean;
  // Under the rows, scrolled with them (report-answers.tsx)
  answers?: ReactNode;
  // At the bottom, always in sight
  foot?: ReactNode;
  rows: ReportRow[];
  shown: string;
  onShow: (id: string) => void;
  // A row's close button: that report only (R24)
  onCloseRow: (id: string) => void;
  // Rows whose close is running: their close buttons can't be pressed again
  closing?: ReadonlySet<string>;
  // Opened over a narrow window: the focus goes to the row shown, so the keys work in the list at once
  focusShown?: boolean;
  // Opened over a narrow window: a × beside the heading closes it
  onClose?: () => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  // The focus ring only once the keys move in the list: opened by the mouse, the focus is put on the row shown, which
  // the engines may draw as a keyboard focus
  const [keyed, setKeyed] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" || e.key.startsWith("Arrow")) setKeyed(true);
    };
    const onPointer = () => setKeyed(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (focusShown) listRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
  }, [focusShown]);
  const now = Date.now();
  const locale = uiLanguage();
  // ↑ / ↓ go between the rows, as in a list of mail
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...(listRef.current?.querySelectorAll<HTMLButtonElement>(".report-list-row") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = all[at < 0 ? 0 : Math.min(all.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  const list = (
    <ol className="report-list-rows" ref={listRef} onKeyDown={onKeyDown}>
      {rows.map((r) => {
        const current = r.entry.id === shown;
        return (
          // Two controls side by side: the row, and its close button, which is not inside the row's button (R24)
          <li key={r.entry.id} className={`report-list-item${current ? " current" : ""}`} data-report={r.entry.id}>
            <button
              type="button"
              className={`report-list-row${current ? " current" : ""}${r.entry.withdrawn ? " withdrawn" : ""}`}
              aria-current={current ? "true" : undefined}
              onClick={() => onShow(r.entry.id)}
            >
              <span className="report-list-top">
                <span className="report-list-name">{r.name}</span>
                <time className="report-list-time" dateTime={new Date(r.entry.sentAt).toISOString()} title={rowTimeFull(r.entry.sentAt, locale)}>
                  {rowTime(r.entry.sentAt, now, locale)}
                </time>
              </span>
              <Phrase text={r.entry.title} className="report-list-title" />
              {r.entry.withdrawn ? (
                <span className="report-list-state">
                  <MdOutlineHourglassDisabled aria-hidden />
                  {t("reportListWithdrawn")}
                </span>
              ) : (
                isUnsent(r.written) && (
                  <span className="report-list-state writing">
                    <MdOutlineEditNote aria-hidden />
                    {t("reportListWriting")}
                  </span>
                )
              )}
            </button>
            <button
              type="button"
              className="report-list-row-close"
              aria-label={t("reportRowClose", shortTitle(r.entry.title))}
              title={t("reportRowClose", shortTitle(r.entry.title))}
              disabled={closing?.has(r.entry.id)}
              onClick={() => onCloseRow(r.entry.id)}
            >
              <MdClose aria-hidden />
            </button>
          </li>
        );
      })}
    </ol>
  );
  return (
    <nav className={`report-list${keyed ? " keyed" : ""}${foot ? " with-foot" : ""}`} inert={held || undefined} aria-label={t("reportListHeading", String(rows.length))}>
      <div className="report-list-head">
        <h2 className="report-list-heading">{t("reportListHeading", String(rows.length))}</h2>
        {onClose && (
          // With its words, framed: the rows have × buttons of their own right under it, which end a report (R24)
          <button type="button" className="report-list-close" onClick={onClose}>
            <MdClose aria-hidden />
            {t("reportListClose")}
          </button>
        )}
      </div>
      {foot ? (
        <div className="report-list-scroll">
          {list}
          {answers}
        </div>
      ) : (
        list
      )}
      {foot}
    </nav>
  );
}
