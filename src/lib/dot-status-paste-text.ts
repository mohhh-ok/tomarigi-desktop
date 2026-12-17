// The text the settings' Watched folders section offers to paste into a ChatGPT dot's instructions, so the dot writes its
// state into its status file (docs/design/chatgpt-dots.md "The dot's status file"). The command is the same in both
// languages, and tests/dot-status-paste-text.test.ts runs it and reads its line back
import { DOT_STATUS_PATH } from "./chatgpt-dots.ts";
import { isJapaneseLanguage } from "./language.ts";

/** Appends one line to the status file: the folder is made and the time taken from this Mac's clock by the command */
export const DOT_STATUS_COMMAND =
  `python3 -c 'import datetime,json,os,sys;p=os.path.expanduser("${DOT_STATUS_PATH}");` +
  `os.makedirs(os.path.dirname(p),exist_ok=True);open(p,"a",encoding="utf-8").write(json.dumps(` +
  `{"at":datetime.datetime.now().astimezone().isoformat(timespec="seconds"),"state":sys.argv[1],"text":sys.argv[2]},` +
  `ensure_ascii=False)+"\\n")' STATE 'TEXT'`;

const JA = `## Tomarigi に状態を知らせる

この Mac では Tomarigi というアプリが、あなたの状態を鳥の姿で表示しています。状態が正しく出るように、次のとおりファイルに 1 行ずつ書き足してください。

- メッセージを受け取ったら、ほかの何よりも先に、状態 \`working\` と、これからすることを書く
- 返事を送る直前の最後の手順で、作業を終えたなら状態 \`done\` と結果の要約を、ユーザーの返事や確認を待つなら状態 \`waiting\` と待っていることを書く
- 説明は日本語で 30 文字以内にし、半角の \`'\` を入れない（コマンドが壊れるため）
- 書くときは次のコマンドだけを使い、\`STATE\` と \`TEXT\` を置き換える。フォルダはコマンドが作り、時刻はコマンドがこの Mac の時計から取るので、自分で書かない

\`\`\`
${DOT_STATUS_COMMAND}
\`\`\`

- このファイルに書いていることは、返事の中で触れない
`;

const EN = `## Tell Tomarigi your state

On this Mac, an app called Tomarigi shows your state as a bird. So that it shows the right state, append one line to a file as follows.

- When you get a message, before anything else, write the state \`working\` and what you are about to do
- As your last step right before you send your answer, write the state \`done\` and a summary of the result if you finished, or the state \`waiting\` and what you are waiting for if you need the user's reply or a check
- Keep the description to 30 characters or fewer, in English, with no apostrophe (\`'\`), which breaks the command: write "I will", not "I'll"
- Write only with this command, replacing \`STATE\` and \`TEXT\`. The command creates the folder and takes the time from this Mac's clock, so don't write them yourself

\`\`\`
${DOT_STATUS_COMMAND}
\`\`\`

- Don't mention this file in your answers
`;

/** The text in the UI language: Japanese for `ja…`, English for every other language */
export function dotStatusPasteText(lang: string): string {
  return isJapaneseLanguage(lang) ? JA : EN;
}
