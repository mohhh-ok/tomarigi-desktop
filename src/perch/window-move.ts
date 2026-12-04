// The one way the page starts moving the floating window (docs/design/window-and-menu-bar.md "Moving the floating
// window by dragging"). On macOS the Rust side moves the window itself from the press to the release
// (src-tauri/src/window_move.rs); Tauri's startDragging stopped after a few points there. tests/window-move.test.ts
// keeps every other file off startDragging
import { invoke } from "@tauri-apps/api/core";

export function startWindowMove(): void {
  invoke("window_move_start").catch(() => {});
}
