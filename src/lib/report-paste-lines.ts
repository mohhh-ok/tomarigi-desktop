// The lines the user pastes so the agent reads R19's text from the skill's folder (R27 in docs/design/reports.md,
// "The lines shown"): an `@` line for Claude Code's CLAUDE.md, a SessionStart hook for Codex's config.toml
import { pasteFileName, type PasteLanguage } from "./report-paste-text.ts";
import { APP_NAME } from "./this-app.ts";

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

/** The hook's name: Codex shows `statusMessage` as the hook's title in its review and `/hooks` lists ("Unnamed hook"
 * without one, `hooks_browser_view.rs`) and while it runs */
export const CODEX_HOOK_NAME: Record<PasteLanguage, string> = {
  ja: `${APP_NAME}: 報告の送り方を読み込む`,
  en: `${APP_NAME}: load how to send reports`,
};

/** A SessionStart hook's tables for Codex's config.toml. A resumed or forked session has the text already */
export function sessionStartHook(command: string, name?: string): string {
  return [
    "[[hooks.SessionStart]]",
    'matcher = "startup|clear|compact"',
    "[[hooks.SessionStart.hooks]]",
    'type = "command"',
    // TOML basic strings: JSON's escapes of `"` and `\` are TOML's
    `command = ${JSON.stringify(command)}`,
    ...(name === undefined ? [] : [`statusMessage = ${JSON.stringify(name)}`]),
  ].join("\n");
}

/** The tables pasted at the end of `~/.codex/config.toml` */
export function codexHook(skillFolder: string, lang: PasteLanguage, windows: boolean): string {
  return sessionStartHook(codexCommand(skillFolder, lang, windows), CODEX_HOOK_NAME[lang]);
}
