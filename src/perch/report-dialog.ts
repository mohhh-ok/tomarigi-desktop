// The report window's dialogs (R8's, the withdrawn report's and the window's close, R20, R24): Tab and Shift+Tab go
// round their buttons, Enter and Space are left to the focused one. The enlarged view (R18) goes round its own the same way
import type React from "react";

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
