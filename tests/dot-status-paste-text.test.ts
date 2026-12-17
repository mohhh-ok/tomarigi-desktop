// The text a ChatGPT dot is given to write its state (docs/design/chatgpt-dots.md "The dot's status file"): one per UI
// language, and its command, run as the dot runs it, appends a line Tomarigi reads back. The command runs with HOME set
// to a temporary folder, so the real ~/.tomarigi is never touched. It needs python3, which the CI's test job (ubuntu)
// and macOS have; a machine without it fails here rather than skipping, since the dot runs this same command
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOT_STATUS_COMMAND, dotStatusPasteText } from "../src/lib/dot-status-paste-text.ts";
import { DOT_STATUS_PATH, parseDotStatusLine } from "../src/lib/chatgpt-dots.ts";

/** The command as written in the text, with STATE and TEXT replaced as the dot is asked to */
function commandIn(text: string, state: string, note: string): string {
  const block = /```\n([\s\S]*?)\n```/.exec(text);
  if (!block) throw new Error("no command block");
  return block[1].replace(/ STATE 'TEXT'$/, ` ${state} '${note}'`);
}

describe("dotStatusPasteText", () => {
  test("Japanese for ja, English for every other language", () => {
    for (const lang of ["ja", "ja-JP"]) expect(dotStatusPasteText(lang)).toContain("Tomarigi に状態を知らせる");
    for (const lang of ["en", "en-US", "fr", ""]) expect(dotStatusPasteText(lang)).toContain("Tell Tomarigi your state");
  });

  test("each text asks for the three states, the 30 characters in its language, and to stay quiet about it", () => {
    for (const [lang, parts] of [
      ["ja", ["`working`", "`done`", "`waiting`", "日本語で 30 文字以内", "返事の中で触れない"]],
      ["en", ["`working`", "`done`", "`waiting`", "30 characters or fewer, in English", "Don't mention this file"]],
    ] as const) {
      for (const part of parts) expect(dotStatusPasteText(lang)).toContain(part);
    }
  });

  test("both texts carry the same command", () => {
    expect(commandIn(dotStatusPasteText("ja"), "STATE", "TEXT")).toBe(DOT_STATUS_COMMAND);
    expect(commandIn(dotStatusPasteText("en"), "STATE", "TEXT")).toBe(DOT_STATUS_COMMAND);
  });

  test("the command, run with python3, makes the folder and appends lines Tomarigi reads back", () => {
    const home = mkdtempSync(join(tmpdir(), "tomarigi-dot-status-"));
    try {
      const env = { ...process.env, HOME: home };
      const before = Date.now();
      execFileSync("sh", ["-c", commandIn(dotStatusPasteText("ja"), "working", "ビルドを確かめる")], { env });
      execFileSync("sh", ["-c", commandIn(dotStatusPasteText("en"), "done", "Build fixed")], { env });
      const lines = readFileSync(join(home, DOT_STATUS_PATH.replace(/^~\//, "")), "utf8").trimEnd().split("\n");
      const parsed = lines.map((l) => parseDotStatusLine(l, Date.now()));
      expect(parsed.map((l) => [l?.state, l?.text])).toEqual([
        ["working", undefined],
        ["done", "Build fixed"],
      ]);
      expect(JSON.parse(lines[0]).text).toBe("ビルドを確かめる");
      // Whole seconds of this machine's clock, with its offset
      for (const l of parsed) expect(Math.abs((l?.at ?? 0) - before)).toBeLessThan(5_000);
      expect(JSON.parse(lines[0]).at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
