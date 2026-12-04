import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const pages = files(join(ROOT, "src")).map((path) => ({ path: relative(ROOT, path), text: readFileSync(path, "utf8") }));
const ENTRY = join("src", "perch", "window-move.ts");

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
    expect(callers).toEqual([join("src", "perch", "App.tsx"), join("src", "perch", "garden-fade.ts"), join("src", "perch", "garden.tsx")]);
    const entry = pages.find(({ path }) => path === ENTRY)?.text ?? "";
    expect(entry).toContain('invoke("window_move_start")');
  });
});
