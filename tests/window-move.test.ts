import { describe, expect, test } from "bun:test";
import { SRC, textsUnder } from "./helpers/files.ts";

const pages = textsUnder(SRC, /\.tsx?$/);
const ENTRY = "perch/window-move.ts";

describe("the floating window is moved through one entry (docs/design/window-and-menu-bar.md)", () => {
  test("no page calls Tauri's startDragging, which stopped after a few points on macOS 27", () => {
    const offenders = pages.filter(({ text }) => /\bstartDragging\s*\(/.test(text)).map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  test("the background, the handle and the concierge start the move through startWindowMove", () => {
    const callers = pages
      .filter(({ path }) => path !== ENTRY)
      .filter(({ text }) => /\bstartWindowMove\(\)/.test(text))
      .map(({ path }) => path)
      .sort();
    expect(callers).toEqual(["perch/App.tsx", "perch/garden-fade.ts", "perch/garden.tsx"]);
    const entry = pages.find(({ path }) => path === ENTRY)?.text ?? "";
    expect(entry).toContain('invoke("window_move_start")');
  });
});
