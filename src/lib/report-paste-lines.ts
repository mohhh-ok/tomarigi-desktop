// The lines the user pastes so the agent reads R19's text from the skill's folder (R27 in docs/design/reports.md,
// "The lines shown"): an `@` line for Claude Code's CLAUDE.md, a SessionStart hook for Codex's config.toml
import { pasteFileName, type PasteLanguage } from "./report-paste-text.ts";

/** `@<skill folder>/reply-as-report.<lang>.md`. Claude Code's docs: forward slashes on Windows, `\` before a space */
export function claudeLine(skillFolder: string, lang: PasteLanguage): string {
  const path = `${skillFolder.replace(/\\/g, "/").replace(/\/+$/, "")}/${pasteFileName(lang)}`;
  return `@${path.replace(/ /g, "\\ ")}`;
}

/** The program in the skill's folder the hook runs: the `send` script, or `send.exe` in Windows' copy */
export function codexCommand(skillFolder: string, lang: PasteLanguage, windows: boolean): string {
  const sep = windows ? "\\" : "/";
  const folder = skillFolder.replace(/[\\/]+$/, "");
  return `"${folder}${sep}${windows ? "send.exe" : "send"}" --print-text ${lang}`;
}

/** The tables pasted at the end of `~/.codex/config.toml`. A resumed or forked session has the text already */
export function codexHook(skillFolder: string, lang: PasteLanguage, windows: boolean): string {
  return [
    "[[hooks.SessionStart]]",
    'matcher = "startup|clear|compact"',
    "[[hooks.SessionStart.hooks]]",
    'type = "command"',
    // A TOML basic string: JSON's escapes of `"` and `\` are TOML's
    `command = ${JSON.stringify(codexCommand(skillFolder, lang, windows))}`,
  ].join("\n");
}
