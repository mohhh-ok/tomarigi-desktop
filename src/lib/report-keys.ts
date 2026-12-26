// docs/design/reports.md "Keyboard shortcuts (R20)"
import type { HostPlatform } from "./host-platform";

export type ReportKeyAction =
  | "find"
  | "findNext"
  | "findPrev"
  | "larger"
  | "smaller"
  | "resetSize"
  | "close"
  | "closeAll"
  | "selectReport"
  | "escape";

export interface KeyEventLike {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

/** A non-Latin layout gives a non-Latin `key`; browsers then take a shortcut's letter from the physical key */
function letterOf(e: KeyEventLike): string | null {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase();
  const m = /^Key([A-Z])$/.exec(e.code ?? "");
  return m ? m[1].toLowerCase() : null;
}

/**
 * WebKit gives the key that ends a composition keyCode 229 with isComposing false. Esc goes by `composing` (a
 * composition is open in the page or has just ended) instead of keyCode 229, so an Esc given keyCode 229 outside a
 * composition still closes. ⌘W is the page's on a Mac too: the app menu's Close Window would reach the app as the close
 * button does, which ends every report (R24), while ⌘W ends the report shown
 */
export function reportKey(
  e: KeyEventLike,
  platform: HostPlatform,
  { inField = false, composing = false }: { inField?: boolean; composing?: boolean } = {},
): ReportKeyAction | null {
  if (e.isComposing) return null;
  if (e.key === "Escape") return composing || e.metaKey || e.ctrlKey || e.altKey ? null : "escape";
  if (e.keyCode === 229) return null;
  const cmd = platform === "mac" ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!cmd || e.altKey) return null;
  if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") return "larger";
  if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") return "smaller";
  if (e.key === "0") return e.shiftKey ? null : "resetSize";
  const letter = letterOf(e);
  if (letter === "f") return e.shiftKey ? null : "find";
  if (letter === "g") return e.shiftKey ? "findPrev" : "findNext";
  if (letter === "w") return e.shiftKey ? "closeAll" : "close";
  if (letter === "a") return e.shiftKey || inField ? null : "selectReport";
  return null;
}

export interface OpenParts {
  /** A media drag that has started (past its 4 px) */
  dragging: boolean;
  /** The close dialog (R8) */
  dialog: boolean;
  /** The enlarged view (R18) */
  lightbox: boolean;
  /** The box by a selection */
  box: boolean;
  search: boolean;
}

export type EscTarget = "drag" | "dialog" | "lightbox" | "box" | "search";

export function escapeTarget(open: OpenParts): EscTarget | null {
  if (open.dragging) return "drag";
  if (open.dialog) return "dialog";
  if (open.lightbox) return "lightbox";
  if (open.box) return "box";
  if (open.search) return "search";
  return null;
}

export function keyEffect(action: ReportKeyAction, open: OpenParts): "run" | "swallow" | "pass" {
  if (action === "escape") {
    const target = escapeTarget(open);
    return target === null || target === "drag" ? "pass" : "run";
  }
  if (open.dialog) return "swallow";
  if (open.lightbox) return action === "close" || action === "closeAll" ? "run" : "swallow";
  if ((action === "findNext" || action === "findPrev") && !open.search) return "swallow";
  return "run";
}

/**
 * Whether the webview takes the key for going back or forward in its history. A window used again has the pages it
 * showed before there, a blank one among them ("Opening by itself", Closing it). `typing`: the focus is in a field that
 * can be typed in, where Backspace erases
 */
export function goesInHistory(e: KeyEventLike, platform: HostPlatform, typing: boolean): boolean {
  if (e.key === "BrowserBack" || e.key === "BrowserForward") return true;
  if (e.key === "Backspace") return !typing && !e.isComposing && e.keyCode !== 229 && !e.metaKey && !e.ctrlKey && !e.altKey;
  if (platform === "mac") return false;
  return (e.key === "ArrowLeft" || e.key === "ArrowRight") && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
}
