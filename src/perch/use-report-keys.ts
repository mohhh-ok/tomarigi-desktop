// The report window's one key listener (docs/design/reports.md "Keyboard shortcuts (R20)"): the key table gives the
// action, what is open decides whether it runs, and Esc closes one thing in R20's order wherever the focus is
import { useEffect, useRef } from "react";
import { escapeTarget, keyEffect, keyPlatform, reportKey, type EscTarget, type OpenParts, type ReportKeyAction } from "@/lib/report-keys";

/** A field the user types in: its own ⌘A selects its text */
function isField(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !["button", "checkbox", "radio", "submit", "reset", "file", "range", "color"].includes(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

export interface ReportKeyHandlers {
  open: () => Omit<OpenParts, "dragging">;
  /** Esc: close that one */
  closeOne: (target: Exclude<EscTarget, "drag">) => void;
  run: (action: Exclude<ReportKeyAction, "escape">) => void;
}

/** `menuCloses`: the app menu has Close Window on ⌘W (the app on a Mac), so ⌘W is left to it */
export function useReportKeys(handlers: ReportKeyHandlers, { menuCloses }: { menuCloses: boolean }) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const platform = keyPlatform(navigator as Navigator & { userAgentData?: { platform?: string } });
    // From compositionstart until the task after compositionend, so the Esc that ends a composition, whichever side of
    // compositionend WebKit puts its keydown, closes nothing
    let composing = false;
    let settle = 0;
    const onCompositionStart = () => {
      clearTimeout(settle);
      composing = true;
    };
    const onCompositionEnd = () => {
      clearTimeout(settle);
      settle = window.setTimeout(() => void (composing = false));
    };
    const onKey = (e: KeyboardEvent) => {
      const action = reportKey(e, platform, {
        inField: isField(document.activeElement),
        menuCloses: menuCloses && platform === "mac",
        composing,
      });
      if (!action) return;
      // A media drag past its 4 px: its own listener ends it on Esc (R15)
      const open: OpenParts = { ...ref.current.open(), dragging: document.body.classList.contains("report-media-dragging") };
      const effect = keyEffect(action, open);
      if (effect === "pass") return;
      e.preventDefault();
      e.stopPropagation();
      if (effect === "swallow") return;
      if (action === "escape") {
        const target = escapeTarget(open);
        if (target && target !== "drag") ref.current.closeOne(target);
      } else ref.current.run(action);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("compositionstart", onCompositionStart, true);
    window.addEventListener("compositionend", onCompositionEnd, true);
    return () => {
      clearTimeout(settle);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("compositionstart", onCompositionStart, true);
      window.removeEventListener("compositionend", onCompositionEnd, true);
    };
  }, [menuCloses]);
}
