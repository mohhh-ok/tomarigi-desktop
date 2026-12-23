// The report window's dialogs (R8's, the withdrawn report's, the window's close and the replacing of a value, R20, R24, #85): Tab and Shift+Tab go
// round their buttons, Enter and Space are left to the focused one. The enlarged view (R18) goes round its own the same way
import type React from "react";
import type { ReactNode } from "react";

/** Moves the focus to the next (or, `back`, the previous) of `selector` in `root`, going round; false when there is none */
export function focusRound(root: ParentNode | null | undefined, selector: string, back: boolean): boolean {
  const all = [...(root?.querySelectorAll<HTMLElement>(selector) ?? [])];
  if (!all.length) return false;
  const at = all.indexOf(document.activeElement as HTMLElement);
  all[back ? (at <= 0 ? all.length - 1 : at - 1) : (at + 1) % all.length].focus();
  return true;
}

export function cycleFocus(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== "Tab") return;
  if (focusRound(e.currentTarget, "button:not([disabled])", e.shiftKey)) e.preventDefault();
}

/** The question over the window; `actions` are its buttons, the one that takes the focus with `autoFocus`. `described`:
 * a screen reader reads the details too as it opens */
export function ReportDialog({
  id = "report-dialog",
  backdrop,
  title,
  described,
  children,
  actions,
}: {
  id?: string;
  backdrop?: string;
  title: string;
  described?: boolean;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className={`report-dialog-backdrop${backdrop ? ` ${backdrop}` : ""}`}>
      <div
        className="report-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={described ? `${id}-detail` : undefined}
        onKeyDown={cycleFocus}
      >
        {/* The words scroll inside when the window is low; the buttons stay in view together (R20) */}
        <div className="report-dialog-text">
          <p id={`${id}-title`} className="report-dialog-title">
            {title}
          </p>
          {described ? <div id={`${id}-detail`}>{children}</div> : children}
        </div>
        <div className="report-dialog-actions">{actions}</div>
      </div>
    </div>
  );
}
