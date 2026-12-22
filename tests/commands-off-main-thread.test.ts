import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Commands of these files that may run on the main thread: a check of a few folders, a save the user pressed */
const SHORT = ["default_roots", "save_download"];

test("commands that read transcripts don't run on the main thread, where the window's move waits for them", () => {
  const onMain = ["fs.rs", "liveness.rs"].flatMap((name) => {
    const text = readFileSync(join(import.meta.dir, "..", "src-tauri", "src", name), "utf8");
    return [...text.matchAll(/#\[tauri::command\]\s*pub\(crate\) fn (\w+)/g)].map((m) => m[1]);
  });
  expect(onMain.sort()).toEqual(SHORT);
});
