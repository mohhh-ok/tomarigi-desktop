/** How far a jump got, as FocusLevel in src-tauri/src/focus/mod.rs serializes it. pane: the pane was focused. app: only
 * the terminal app was brought to the front. none: nothing was done. permission: macOS refused Tomarigi's control of
 * the terminal app (docs/design/jumping-to-terminal.md) */
export const FOCUS_LEVELS = ["pane", "app", "none", "permission"] as const;
export type FocusLevel = (typeof FOCUS_LEVELS)[number];
export type FocusResult = { level: FocusLevel; detail: string };
