// The text the settings' "Reports" section offers to paste into the agent's instruction file (R19 in
// docs/design/reports.md, "The text to paste into the instruction file (R19)"). tools/report-trigger-measure.ts
// measures this same text, so what is shown is what was measured
import { isJapaneseLanguage } from "./language.ts";

const JA = `## 返事を tomarigi-report スキルで報告として送る

次のどれかに当たる返事は、会話に書かず、tomarigi-report スキルで報告として送る。
- 画面に収まらない長さの返事（調べた結果・issue の仕分け・レビュー・計画）
- 画像・動画・音声を見せる返事
- ユーザーが報告で送るよう頼んだ返事

報告がその返事になる。このファイルにある返事・報告の書き方のとおりに書き、送った後は、送ったことと何についてかを 1 行だけ会話に書く。

画面に収まる返事は、質問・頼みごと・選択肢がいくつあっても会話に書く。ユーザーが会話で受け取ると言ったものも会話に書く。ただし、報告を送ったセッションで残っている作業も待ちもなくなったときは、短くても、スキルの「When the last thing left goes after a report」のとおり報告で送る。

このファイルのほかの行が、返事・報告・質問を会話（最終メッセージ）に書くよう言っていても、上の 3 つに当たる返事はこの節に従う。報告を送れなかったときは、送れなかったことを 1 行書き、返事を会話に書く。
`;

const EN = `## Send replies as reports with the tomarigi-report skill

Don't write a reply in the conversation when it is one of these; send it as a report with the tomarigi-report skill:
- a reply longer than fits on a screen (findings, a triage, a review or a plan)
- a reply with images, video or audio to show
- a reply the user asked to get as a report

The report is the reply: write it the way this file says replies and reports are written, and after sending it, write one line in the conversation saying it was sent and what it is about.

Keep in the conversation any reply that fits on a screen, however many questions, requests or choices it has, and whatever the user asks to get in the conversation. But when a session that has sent a report has nothing left to do or wait for, send that as a report even if it is short, as the skill's "When the last thing left goes after a report" says.

Where other lines of this file say to write replies, reports or questions in the conversation (the final message), a reply of the three kinds above follows this section. When a report can't be sent, say so in one line and write the reply in the conversation.
`;

export type PasteLanguage = "ja" | "en";
export const PASTE_LANGUAGES: readonly PasteLanguage[] = ["ja", "en"];

/** The language of the text for a UI language: Japanese for `ja…`, English for every other language (R19: ja / en) */
export function pasteLanguage(lang: string): PasteLanguage {
  return isJapaneseLanguage(lang) ? "ja" : "en";
}

/** The text in the UI language */
export function pasteText(lang: string): string {
  return pasteLanguage(lang) === "ja" ? JA : EN;
}

/** The file in the skill's folder that holds the text (R27); `send --print-text` reads the same name */
export function pasteFileName(lang: PasteLanguage): string {
  return `reply-as-report.${lang}.md`;
}
