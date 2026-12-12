// The report window's keyboard shortcuts (docs/design/reports.md "Keyboard shortcuts (R20)"): one table from a key
// event to an action, per platform, and what an action does with what the window has open

export type KeyPlatform = "mac" | "other";

export type ReportKeyAction =
  | "find"
  | "findNext"
  | "findPrev"
  | "larger"
  | "smaller"
  | "resetSize"
  | "close"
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

/** Whether the app runs on a Mac, from what the engine says of its platform */
export function keyPlatform(nav: { userAgentData?: { platform?: string }; platform?: string; userAgent?: string }): KeyPlatform {
  const said = nav.userAgentData?.platform || nav.platform || nav.userAgent || "";
  return /mac/i.test(said) ? "mac" : "other";
}

/** The letter of a key: from `key` when it is a Latin letter, else from the physical key (`KeyF`), as browsers do */
function letterOf(e: KeyEventLike): string | null {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase();
  const m = /^Key([A-Z])$/.exec(e.code ?? "");
  return m ? m[1].toLowerCase() : null;
}

/**
 * The action of a key event in the report window, or null. ⌘ is Ctrl off a Mac; Alt makes it no shortcut; nothing
 * fires while the IME composes (WebKit gives the key that ends a composition keyCode 229 with isComposing false).
 * Esc goes by `composing` (a composition is open in the page or has just ended) instead of keyCode 229, as the box by
 * a selection and the enlarged view did before R20, so an Esc given keyCode 229 outside a composition still closes.
 * `inField`: the focus is in a text field, where ⌘A is the field's own. `menuCloses`: an app menu has Close Window on ⌘W
 * (the app on a Mac; not the browser mock), which goes the close button's way, so the page leaves ⌘W to it
 */
export function reportKey(
  e: KeyEventLike,
  platform: KeyPlatform,
  {
    inField = false,
    menuCloses = platform === "mac",
    composing = false,
  }: { inField?: boolean; menuCloses?: boolean; composing?: boolean } = {},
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
  if (letter === "w") return e.shiftKey || menuCloses ? null : "close";
  if (letter === "a") return e.shiftKey || inField ? null : "selectReport";
  return null;
}

/** What the window has open when a key comes */
export interface OpenParts {
  /** A media drag that has started (past its 4 px) */
  dragging: boolean;
  /** The close dialog (R8) */
  dialog: boolean;
  /** The enlarged view (R18) */
  lightbox: boolean;
  /** The box by a selection */
  box: boolean;
  /** The search bar */
  search: boolean;
}

export type EscTarget = "drag" | "dialog" | "lightbox" | "box" | "search";

/** What Esc closes: one thing per press, in R20's order, the media drag's own Esc first */
export function escapeTarget(open: OpenParts): EscTarget | null {
  if (open.dragging) return "drag";
  if (open.dialog) return "dialog";
  if (open.lightbox) return "lightbox";
  if (open.box) return "box";
  if (open.search) return "search";
  return null;
}

/**
 * What an action does: `run` it (and cancel the event), `swallow` the event (cancel it, do nothing), or `pass` it on
 * untouched. The dialog is modal; the enlarged view keeps ⌘F and the size keys from acting under it, but not ⌘W
 */
export function keyEffect(action: ReportKeyAction, open: OpenParts): "run" | "swallow" | "pass" {
  if (action === "escape") {
    const target = escapeTarget(open);
    return target === null || target === "drag" ? "pass" : "run";
  }
  if (open.dialog) return "swallow";
  if (open.lightbox) return action === "close" ? "run" : "swallow";
  if ((action === "findNext" || action === "findPrev") && !open.search) return "swallow";
  return "run";
}
