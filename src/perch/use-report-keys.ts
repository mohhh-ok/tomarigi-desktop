// docs/design/reports.md "Keyboard shortcuts (R20)"
import { useEffect, useRef } from "react";
import { hostPlatform } from "@/lib/host-platform";
import { escapeTarget, goesInHistory, keyEffect, reportKey, type EscTarget, type OpenParts, type ReportKeyAction } from "@/lib/report-keys";

function isField(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !["button", "checkbox", "radio", "submit", "reset", "file", "range", "color"].includes(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

export interface ReportKeyHandlers {
  open: () => Omit<OpenParts, "dragging">;
  closeOne: (target: Exclude<EscTarget, "drag">) => void;
  run: (action: Exclude<ReportKeyAction, "escape">) => void;
  // Something over the whole report takes the keys (the list open over a narrow window, R21)
  paused?: () => boolean;
}

/**
 * While `active`, something over the report (the list over a narrow window, the window's close dialog, R21, R24) takes
 * the report's keys first: the actions `takes` accepts are cancelled, stopped and given to `run`; the others go on
 */
export function useReportKeysOver(
  active: boolean,
  takes: (action: ReportKeyAction) => boolean,
  run: (action: ReportKeyAction) => void,
) {
  const ref = useRef({ takes, run });
  ref.current = { takes, run };
  useEffect(() => {
    if (!active) return;
    const platform = hostPlatform(navigator);
    const onKey = (e: KeyboardEvent) => {
      const action = reportKey(e, platform);
      if (!action || !ref.current.takes(action)) return;
      e.preventDefault();
      e.stopPropagation();
      ref.current.run(action);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active]);
}

export function useReportKeys(handlers: ReportKeyHandlers) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const platform = hostPlatform(navigator);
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
      if (ref.current.paused?.()) return;
      const action = reportKey(e, platform, {
        inField: isField(document.activeElement),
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
  }, []);
}

function canTypeIn(el: Element | null): boolean {
  if (!isField(el)) return false;
  return !((el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) && (el.readOnly || el.disabled));
}

/** Nothing the user presses takes the window back to a page it showed before (goesInHistory; the mouse's side buttons) */
export function useNoHistory() {
  useEffect(() => {
    const platform = hostPlatform(navigator);
    const onKey = (e: KeyboardEvent) => {
      if (goesInHistory(e, platform, canTypeIn(document.activeElement))) e.preventDefault();
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onMouse, true);
    window.addEventListener("mouseup", onMouse, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onMouse, true);
      window.removeEventListener("mouseup", onMouse, true);
    };
  }, []);
}
