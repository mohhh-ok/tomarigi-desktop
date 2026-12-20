// The list of reports at the report window's left, or over it in a narrow window (docs/design/reports.md "One window
// for every report (R21)")
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MdClose, MdOutlineEditNote, MdOutlineHourglassDisabled } from "react-icons/md";
import { t, uiLanguage } from "@/lib/i18n";
import { rowTime, rowTimeFull, type ReportRow } from "@/lib/report-list";
import { Phrase } from "./phrase";

export function ReportList({
  rows,
  shown,
  onShow,
  focusShown,
  onClose,
}: {
  rows: ReportRow[];
  shown: string;
  onShow: (id: string) => void;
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
  return (
    <nav className={`report-list${keyed ? " keyed" : ""}`} aria-label={t("reportListHeading", String(rows.length))}>
      <div className="report-list-head">
        <h2 className="report-list-heading">{t("reportListHeading", String(rows.length))}</h2>
        {onClose && (
          <button type="button" className="report-list-close" aria-label={t("reportListClose")} title={t("reportListClose")} onClick={onClose}>
            <MdClose aria-hidden />
          </button>
        )}
      </div>
      <ol className="report-list-rows" ref={listRef} onKeyDown={onKeyDown}>
        {rows.map((r) => {
          const current = r.entry.id === shown;
          return (
            <li key={r.entry.id}>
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
                  r.writing && (
                    <span className="report-list-state writing">
                      <MdOutlineEditNote aria-hidden />
                      {t("reportListWriting")}
                    </span>
                  )
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
