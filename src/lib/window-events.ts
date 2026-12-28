// The only place a page listens to the app's events. A plain `listen` from @tauri-apps/api/event registers with the
// target Any, and Tauri hands such a listener every event, also those sent with emit_to to another window's label: two
// report windows open, the close sent to one closed the other too. tests/window-events.test.ts keeps every other file
// off `listen`.
import { listen, type EventCallback, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { keepListening } from "./keep-listening";

/** Events sent to this window only (emit_to with its label, or emitTo from another page) */
export async function listenHere<T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> {
  const label = getCurrentWebviewWindow().label;
  return keepListening((h) => listen<T>(event, h, { target: { kind: "WebviewWindow", label } }), handler);
}

/** The events the app sends to every window (Rust `emit`, the page's `emit`); the test checks each is sent that way */
export const APP_WIDE_EVENTS = [
  "reports-changed",
  "reports-answers-changed",
  "close-requests-changed",
  "update-status",
  "window-mode",
  "window-user-size",
  "garden-fade",
  "garden-fade-bird",
  "key-imported",
  "settings-changed",
] as const;
export type AppWideEvent = (typeof APP_WIDE_EVENTS)[number];

/** An event every window gets */
export function listenAll<T>(event: AppWideEvent, handler: EventCallback<T>): Promise<UnlistenFn> {
  return keepListening((h) => listen<T>(event, h), handler);
}
