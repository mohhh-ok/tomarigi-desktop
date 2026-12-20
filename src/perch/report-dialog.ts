// The report window's dialogs (R8's, the withdrawn report's and the window's close, R20, R24): Tab and Shift+Tab go
// round their buttons, Enter and Space are left to the focused one
import type React from "react";

export function cycleFocus(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== "Tab") return;
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
  if (!all.length) return;
  e.preventDefault();
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  all[e.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : (at + 1) % all.length].focus();
}
