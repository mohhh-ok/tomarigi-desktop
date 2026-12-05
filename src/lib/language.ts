// Imports nothing: tools run by node (tools/settings-window-shot.mjs) import report-paste-text.ts, which imports this

/** Whether a language tag is Japanese (`ja`, `ja-JP`, `JA`…) */
export function isJapaneseLanguage(lang: string): boolean {
  return lang.toLowerCase().startsWith("ja");
}
