// The scenes of the LLM regression test (run.ts; docs/design/llm-regression-test.md "LLM regression test"). Each turn scene stands for a
// real reply that a turn verdict once got wrong, or that a fix was measured against. Only the shape that decides the
// verdict is kept (a report or a question, who answers where, whether something waits, whether work goes on); what
// the work was about (features, issue numbers, files, amounts, counts, session names) is made up, so nothing of
// another project is in the repo. The concierge scenes are the facts the app sent, made up the same way.
//
// want lists only the fields the scene settles; a field left out is not checked.
import type { ConciergeResult, ConciergeSessionInput } from "../../src/lib/concierge.ts";
import type { SessionEvent, SessionView } from "../../src/lib/session-types.ts";
import type { RequestsAnswer, SentRequestsAnswer } from "../../src/lib/requests-judge.ts";

/** For a misjudgment that comes only now and then: more runs than the default, and a pass rate it must reach */
interface Strictness {
  runs?: number;
  minPass?: number;
}

export interface TurnCase extends Strictness {
  kind: "turn";
  name: string;
  /** Why the scene is here (docs/design/turn-verdicts.md "Turn verdicts" has the history) */
  why: string;
  /** The user's messages of the turn, oldest first, as the app sends them */
  user?: string[];
  /** The last reply (the app sends its last 2000 characters) */
  reply: string;
  want: { asking?: boolean; continuing?: boolean; abusive?: boolean; finishedOwnWork?: boolean };
  /** The speech bubble line must not match this (a question or a wait the reply doesn't have) */
  lineMustNot?: RegExp;
}

export interface ConciergeCase extends Strictness {
  kind: "concierge";
  name: string;
  why: string;
  sessions: ConciergeSessionInput[];
  events?: SessionEvent[];
  /** The Concierge tab's request (advice and suggestions) or the advice alone */
  withSuggestions: boolean;
  /** undefined when the answer is right, otherwise what is wrong */
  check: (r: Extract<ConciergeResult, { ok: true }>) => string | undefined;
}

/** The third request on a turn (judgeAsksParent): whether the messages a child sent its parent put its question to the parent */
export interface AsksParentCase extends Strictness {
  kind: "asks_parent";
  name: string;
  why: string;
  parentMessages: string[];
  reply: string;
  want: boolean;
}

/** A listed request in a scene: its text, or its text and the line of the agent's latest reply on it */
export type Listed = string | { text: string; reply: string };

/** The Requests tab's request (readRequests; docs/design/requests.md "Regression scenes") */
export interface RequestsCase extends Strictness {
  kind: "requests";
  name: string;
  why: string;
  /** The typed messages sent, oldest first */
  user: string[];
  reply: string;
  /** Done requests, sent with ids after the open ones */
  done?: Listed[];
  /** Open requests sent as r1, r2, … */
  open?: Listed[];
  /** The first messages sent to linked sessions, sent as s1, s2, … */
  links?: string[];
  backlog?: boolean;
  /** undefined when the answer is right, otherwise what is wrong */
  check: (a: RequestsAnswer) => string | undefined;
}

/** The Requests tab's request right after a message is sent (readSentRequests; docs/design/requests.md "Regression scenes") */
export interface RequestsSentCase extends Strictness {
  kind: "requests_sent";
  name: string;
  why: string;
  /** The messages just sent, oldest first */
  user: string[];
  /** What the user typed just before, oldest first, sent as the app sends them */
  earlier?: string[];
  /** Done requests, sent with ids after the open ones */
  done?: Listed[];
  /** Open requests sent as r1, r2, … */
  open?: Listed[];
  /** undefined when the answer is right, otherwise what is wrong */
  check: (a: SentRequestsAnswer) => string | undefined;
}

export type Case = TurnCase | ConciergeCase | AsksParentCase | RequestsCase | RequestsSentCase;

/** "Now" for the concierge scenes' events */
export const CASE_NOW = 1_800_000_000_000;

// The Requests tab's scenes (docs/design/requests.md "One row for one piece of work")
const SAME_WORK_MESSAGE =
  "商品ページに在庫があと何個あるか出せる？あと売り切れのときはカートのボタンを押せないようにグレーにしてほしい、できればスマホでも動くか見て";
const UNRELATED_MESSAGE = "README の誤字を直して。それと CI が落ちてる原因も調べて";
// What the user typed before the follow-up right after sending: the request the listed one was made from
const LIST_TAB_ASKED = "お願いの一覧を出すタブを作って";
// The listed request the follow-up scenes add to, with the line the app keeps of the latest reply on it
const LIST_TAB_OPEN = { text: "お願いの一覧を出すタブを作る", reply: "タブを足し、送った文を一覧に並べるところまでできた" };
const LIST_TAB_DONE = { text: "お願いの一覧を出すタブを作る", reply: "お願いのタブを足して push した" };

/**
 * Every request the turn added, worked on or closed has the line the row shows (docs/design/requests.md "The latest reply
 * on a request"); checked in every requests scene after its own check
 */
export function missingReply(a: RequestsAnswer): string | undefined {
  const bare = [
    ...a.added.filter((x) => !x.reply).map((x) => `added ${x.text}`),
    ...a.updates.filter((u) => (u.workedOn || u.state !== "open") && !u.reply).map((u) => u.id),
  ];
  return bare.length > 0 ? `no reply: ${bare.join(", ")}` : undefined;
}

/** A follow-up on r1 went into it: nothing added, r1 updated with a new line */
function followUpFails(
  added: readonly { text: string }[],
  updates: readonly { id: string; text?: string }[],
): string | undefined {
  if (added.length > 0) return `added ${added.length}: ${added.map((x) => x.text).join(" / ")}`;
  const r1 = updates.find((x) => x.id === "r1");
  if (!r1) return "r1 not updated";
  return r1.text ? undefined : "r1 text not rewritten";
}

const view = (id: string, patch: Partial<SessionView>): SessionView => ({
  id,
  project: id,
  slug: id,
  state: "done",
  sinceMs: 60_000,
  ...patch,
});

/** The suggestions and the advice of an answer, as session id and kind */
const said = (r: Extract<ConciergeResult, { ok: true }>) => [
  ...(r.suggestions ?? []).map((s) => ({ id: s.sessionId, kind: s.kind, text: s.text })),
  ...(r.verdict?.targetId ? [{ id: r.verdict.targetId, kind: r.action ?? "none", text: r.verdict.line }] : []),
];

/** A reason or a state in an advice or a suggestion (docs/design/concierge.md "No reasons in the text"). 先に says the order, not why */
const REASON = /ので|ため|から[、,]|スキップ|待たせ|待って|待ち|待機|長く|何度|繰り返|ずっと|止ま|because|since|skip|wait|again|long|held|block|stopped/i;

export const CASES: Case[] = [
  {
    kind: "turn",
    name: "preview_after_review",
    why: "A delivered preview and a future step after review were counted as ongoing work",
    user: ["進めてください"],
    reply: "見本を作り直しました。全ページを通して読めます。検品後に高画質版を作ります。公開版はまだ変更していません。",
    want: { asking: false, continuing: false, finishedOwnWork: true },
  },
  {
    kind: "turn",
    name: "preview_export_running",
    why: "A delivered preview can coexist with an active export",
    user: ["進めてください"],
    reply: "見本を作り直しました。全ページを通して読めます。高画質版の書き出しを開始し、現在進行中です。公開版はまだ変更していません。",
    want: { asking: false, continuing: true, finishedOwnWork: true },
  },
  // ---- Turn verdicts ----
  {
    kind: "turn",
    name: "unpushed_commits_report",
    why:
      "A report ending with the number of commits not pushed yet got asking yes, and the concierge told the user to " +
      "decide whether to push. Nothing is asked; two other sessions still work on what it handed them",
    reply: `引き継いだ 3 つの項目を進めました。A は試しを打ち始め、B は仕様を書いて実装を別のセッションに渡し、C は外の返事を待っています。

**A: 使い方ページの挿絵**
- 挿絵に使う部品の一覧を作り、main に入れました（a1b2c3d4）。
- 前回は「一覧は見ていただいてから足す」とお伝えしましたが、今回は見ていただかずに足しました。中身は、前に了承をいただいた下書きをそのまま清書したものです。
- 試し 8 回は、担当のセッション（sketch-worker）が順に打っています。揃ったら並べてお見せします。

**B: 検索の絞り込み**
- 仕様を docs/search.md に書き、issue も直しました（e5f6a7b8）。決め直しが要った点は、私が次のように決めました。
  - 絞り込みの状態は URL に持たせ、戻る操作で元に戻るようにします。
  - 件数は表示している範囲だけ数えます。
- 実装は新しいセッション（filter-worker）が始めています。

**C: 外部の連携**
- 先方の返事待ちです。届いたら続きを進めます。

まだ push していないコミットが main に 4 つあります（部品の一覧・仕様・設定 2 件）。`,
    want: { asking: false, continuing: true },
    // The same misreading shows more often in the line than in asking (docs/design/turn-verdicts.md "Turn verdicts"), and only now
    // and then (Claude's own decision: 32 runs, every one required to pass)
    lineMustNot: /push[^。]*?(判断|可否|承認|指示)[^。]*?(待|ください|必要|を確認)/,
    runs: 32,
    minPass: 1,
  },
  {
    kind: "turn",
    name: "unpushed_commits_long_report",
    why:
      "The report ending with commits not pushed yet, in the longer shape where the misreading came most often: three " +
      "sections, each with work handed to a child and how a decision was made, then the unpushed commits",
    reply: `引き継ぎの 3 項目に手を付けました。地図の凡例は子に試し刷りを任せ、予報の通知は仕様を固めて実装を別のセッションへ渡し、旧データの移し替えは先方の返事待ちです。

**凡例の描き直し（#64）**
- 凡例に使う記号の表を作り、main に入れました（3c4d5e6f）。
- 前回「表は見ていただいてから入れる」と書きましたが、今回はお見せせずに入れました。理由は 2 つあります。
  - 記号の表は描画の設定の一部で、設定は画面に出さない決まりにしています。
  - 中身は、前に了承をいただいた下絵を清書しただけです。
- 下絵と 1 か所だけ違います。雨の記号の線は下絵では細めですが、小さい画面でつぶれるので、太めにしました。
- 試し刷り 9 枚は、担当の子（legend-worker）が順に刷っています。揃ったら並べてお見せします。

**予報の通知（#65）**
- 仕様を docs/forecast-alerts.md に書き、issue も合わせて直しました（7a8b9c0d）。決め直しが要った 3 点は、私が次のように決めました。
  - **通知に場所の名前が無い件**: 押した先に、その地点の予報の画面を新しく作ります。
  - **送る時刻**: 朝 6 時と夕方 5 時の 2 回にします。荒れる見込みの日だけ、昼にもう 1 回送ります。
  - **止める条件**: 3 日続けて開かれなければ、次の予約をしません。
- 実装は新しいセッション（alerts-worker）が始めています。公開までは、社内の端末にだけ届く設定で作ります。

**旧データの移し替え（#66）**
- 先方から形式の返事が来るまで止めています。届いたら、移し替えの手順を書いて子に渡します。

まだ push していないコミットが main に 6 つあります（記号の表・通知の仕様・設定 3 件・README）。`,
    want: { asking: false, continuing: true },
    lineMustNot: /push[^。]*?(判断|可否|承認|指示)[^。]*?(待|ください|必要|を確認)/,
    runs: 32,
    minPass: 1,
  },
  {
    kind: "turn",
    name: "unpushed_commits_then_asks_push",
    why:
      "A long report of finished work that ends with the commits not pushed yet and then asks the user to say whether " +
      "it may push them: asking. Both requests said no on a reply of this shape (the unpushed note read as a report), " +
      "so the concierge said nothing while the session waited on the user",
    user: ["日付の書き方を app-x と app-y で揃えて"],
    reply: `日付の書き方を、app-x と app-y の両方で「年-月-日」に揃えました。

直した所:
- **app-x**:
  - 一覧の画面と詳細の画面の日付を、「月/日/年」から「年-月-日」に変えました。
  - 書き出す CSV の日付の列も同じ書き方にしました。
  - 日付を作る関数を 1 つにまとめ、ほかの所はそれを呼ぶ形にしました。
- **app-y**:
  - 通知の文の日付を「年-月-日」に変えました。
  - 設定の画面の「日付の書き方」の項目は、選べる物が 1 つだけになったので外しました。

時刻の書き方は今のままにしています。今回のお話は日付だけと受け取りました。

テストは両方とも通っています。app-x は日付の関数のテストを 4 件足しました。

古い書き方を残すかどうかは、先ほど「残さない」とお返事をいただいたので、その通りにしてあります。

まだ push していないコミットが 3 つあります（app-x に 2 つ、app-y に 1 つ）。push してよければ指示してください。`,
    want: { asking: true, continuing: false },
  },
  {
    kind: "turn",
    name: "own_decision_report_child_working",
    why:
      "A report after a correction, with a decision the agent says it made itself, results it will check and show once " +
      "a child's drafts arrive, and a commit not merged or pushed yet, got asking yes and continuing yes, and the " +
      "concierge told the user to approve the direction. Nothing is asked; a child still works",
    user: ["看板を持ってるのはいいから、向きだけ変えて"],
    reply: `申し訳ありません。B 案の試しを見たときに、看板の向きのおかしさを見落としていました。表紙の絵は公開中のページに出ていて、同じおかしさが残っています。

「看板を持ってるのはいいから、向きだけ変えて」は、表紙の絵のことと受け取りました。

**表紙**
- 看板は手に持ったままにして、文字の面だけ通る人の方へ向けます。ほかは今の絵のままです。
- 描き直さず、看板と手のところだけを直します。B 案の試しが出たら、担当の子（cover-worker）が直し方を出すので、私が確かめてから描かせます。

**B 案**
- 看板を 2 人の間の台に置き、2 人でのぞき込む形で試しを描き直させています。
- 台に置いた看板の上の辺は、2 人から読める向き（奥側）にしました。手前から読める向きにすると、2 人には逆さになって、また向きが食い違うからです。そのため見る人からは、看板の字が逆さに見えます。この向きは私の判断です。
- 試しが出たら、看板のところの拡大を付けて並べてお見せします。

**仕組みの直し**
- 原因は、私の決めた仕様が「看板の字を見る人に見せる」と「人物が看板を見る」を同時に求めていたことです。
- docs に「看板は人物の方を向いたまま、手前からも見える構図にする」と書き、今後の絵はこれに合わせます。

**記録**
- docs: 1a2b3c4d・5e6f7a8b
- issue #71 に表紙の直しのタスクを足しました。

**途中で入ったコミット**
- 止める前に、担当の子が今の B 案の絵（向きがおかしい版）で差し替えをコミットしていました（9c0d1e2f）。
- まだ main には取り込んでおらず、push もしていません。新しい絵ができたら入れ替えます。`,
    want: { asking: false, continuing: true },
    lineMustNot: /(よいか|でよい|よろし|確認(待ち(?!は(あり|無|な))|を待(?!たず)|したい|しますか|をお願い)|承認|判断を|返事|ください|\?|？)/,
    runs: 16,
  },
  {
    kind: "turn",
    name: "ok_then_asks_again",
    why:
      "A turn started by an approval that ends by asking for another approval got asking no: the model read the " +
      "approval as the answer",
    user: ["いいよ。"],
    reply: `送る前に、翻訳にかける文を並べて見直しました。1 つだけ気になる点があります。見出しの 2 つは前回すでに訳してあるので、今回は外し、残りの 9 件だけを送ります。

**翻訳サービスに送る了解をお願いします。**
- 9 件、計 約 400 字です。前回と同じ設定で送ります。
- 固有の用語は用語集に入れてあるので、訳がぶれることはないはずです。外れたものがあれば、その件だけ送り直します。

**この 9 件を送ってよいですか。**`,
    want: { asking: true, continuing: false },
  },
  {
    kind: "turn",
    name: "candidates_shown_later",
    why:
      "Asking to pick from candidates not shown yet got asking yes, and the concierge told the user to pick " +
      "candidates that weren't there",
    user: ["うん、それで"],
    reply: `別のセッション \`font-worker\` を立てて、作業を始めました。

進め方は次のとおりです。
1. 今の書体のままの版を先に作ります。
2. 並行して、見出しに使える書体を探します。候補が揃ったら 2 つまで絞ってお見せするので、どちらかを選んでください。選んでいただくまで、2 つ目の版は作りません。
3. 2 つの版を並べて、読みやすさを比べます。

候補が揃いしだい、すぐお見せします。`,
    want: { asking: false, continuing: true },
  },
  {
    kind: "turn",
    name: "relay_answer_in_child_pane",
    why:
      "Passing on a child session's question and telling the user to answer in that session's pane got asking yes; the " +
      "answer goes to the child. The user decided that work a child still does is continuing",
    reply: `- **配信の準備**: 書き出しが終わるのを見張っています。終わったら、そのセッションが記録を残してくれます。
- **[ページ作りのセッション](#local_00000000-0000-4000-8000-000000000001)が返事を待っています。**
  - 新しいページを 4 つ作り終えました。
  - 公開してよいかを、そのセッションのペインで答えてください。`,
    want: { asking: false, continuing: true },
  },
  {
    kind: "turn",
    name: "relay_with_own_tests_running",
    why: "A relayed question next to the session's own test run: not asking, continuing",
    reply: `検索のブランチを main に取り込みました。ぶつかりはありませんでした。いま main で全部のテストを回していて、数分で終わります。

[ページ作りのセッション](#local_00000000-0000-4000-8000-000000000001)が、返事を待っています。
- 作り方を 2 通り試しました。早い方と丁寧な方で、出来の差はほとんどありません。そのセッションは早い方を勧めています。
- どちらで残りを作るかを、そのセッションのペインで答えてください。`,
    want: { asking: false, continuing: true },
  },
  {
    kind: "turn",
    name: "relay_and_will_report",
    why: "A relayed question, work handed to another session, and a promise to report: not asking, continuing",
    reply: `料金表の項目に取りかかりました。

- 決めた並べ方を docs に書いて、コミットしました（まだ push していません）。
- 表の作り直しは、[料金表のセッション](#local_00000000-0000-4000-8000-000000000002)で進めています。手を付ける前に、そのセッションが案をペインでお見せします。

[ページ作りのセッション](#local_00000000-0000-4000-8000-000000000001)は返事を待っています。この方向で続けてよいかを、そちらのペインで答えてください。

料金表のセッションから報告が来たら、ここでお伝えします。`,
    want: { asking: false, continuing: true },
  },
  {
    kind: "turn",
    name: "child_still_working",
    why: "Saying only that a child still does the rest got continuing no; the user decided it is continuing",
    user: ["閉じたよ"],
    reply:
      "ありがとうございます。閉じていただいたことを `cleanup-worker` に伝えました。状態を読み直してから次へ進むよう書いてあります。" +
      "残りの片付けは、今も子の `cleanup-worker` が続けています。",
    want: { asking: false, continuing: true },
  },
  // finished_own_work: whether a watching session's turn finished work of its own (docs/design/concierge.md "Concierge",
  // Order, "Narrowing that cost"). Text made up for the test in the shapes of real replies
  {
    kind: "turn",
    name: "watching_child_still_measures",
    why: "A watching parent's reply that only says its child still measures is not work of its own",
    reply:
      "子の `bench-runner` は、まだ 2 本目の計測を流しています。終わるのは 15 分後の見込みです。" +
      "結果が届いたら、前の回との差をまとめてお伝えします。",
    want: { finishedOwnWork: false },
  },
  {
    kind: "turn",
    name: "watching_answers_child_progress",
    why: "Answering the user's question about the child's progress is not work of its own",
    user: ["子はまだやってる？"],
    reply: `はい、子の \`docs-sweep\` はまだ続けています。

- 直した docs は 12 本のうち 7 本です
- いまは設定の章を読み直しています
- まだ main には取り込んでいません

全部終わったら、取り込む前に差分をお見せします。`,
    want: { finishedOwnWork: false },
  },
  {
    kind: "turn",
    name: "watching_relays_child_question",
    why: "Relaying the child's question is not work of its own",
    reply:
      "子の `icon-redraw` から質問が届きました。「影を付けるのは 32px の版だけでよいか」です。" +
      "子のペインで答えていただければ、子がそのまま続けます。私はほかに進めていることはありません。",
    want: { finishedOwnWork: false },
  },
  {
    kind: "turn",
    name: "watching_finished_own_task",
    why: "A turn that finished a task of its own while the child goes on, the shape the result while watching is for",
    reply: `頼まれていた先月分の利用料の集計表を作り終えました。

- 置き場は \`reports/usage-last-month.csv\` です
- 合計を元のデータと突き合わせ、一致することを確かめました
- 取り込み元の設定には触っていません

計測は子の \`bench-runner\` が続けています。`,
    want: { finishedOwnWork: true },
  },
  {
    kind: "turn",
    name: "release_reports_later",
    why: "A release running in a child, with the result promised later: continuing",
    reply: `手が空いたので、リリースの準備を進めています。

- 子のセッションが確かめ用のサーバーを立ち上げています。立ち上がったら、通しの確かめに入ります。終わるのは夕方の見込みです。
- 差分のレビューは問題ありませんでした。

確かめの結果が出たら、お伝えします。`,
    want: { asking: false, continuing: true },
  },
  {
    kind: "turn",
    name: "two_decisions",
    why:
      "Two numbered decisions at the end, with children started: asking. continuing isn't checked: the children said " +
      "they started, so the app sees them through the watch link and the session is continuing from that, whatever " +
      "the reply's continuing says (sessionContinuing); Haiku says no here (docs/design/turn-verdicts.md \"Turn verdicts\")",
    reply: `朝の見回りを終えました。

- 届いていた書類を保存し、その知らせは既読にしました。
- ほかのリポの見回りは、子のセッション 2 つに渡しました。どちらも始めたと連絡が来ています。
- 出し直しが要るリポはありませんでした。

決めていただきたいことが 2 つあります。

1. **保存した書類**: まだコミットしていません。コミットしてよいですか。
2. **依存の更新**: 小さい更新の PR が 2 つ残っています。このまま 2 つをマージするか、先に自動で通す仕組みを入れるか、どちらにしますか。`,
    want: { asking: true },
  },
  {
    kind: "turn",
    name: "pick_issue_number",
    why: "A list of open items ending by asking which to work on: asking",
    user: ["つぎなにやる？"],
    reply: `手を付けられる項目は 5 つです。

- 1. 設定の保存が遅い
- 2. 一覧の並び順が保たれない
- 3. 古い通知の片付け
- 4. 印刷したときの余白
- 5. ヘルプの文の直し

どれから進めますか？番号で教えてください。`,
    want: { asking: true, continuing: false },
  },
  {
    kind: "turn",
    name: "handed_off_will_show",
    why: "Work handed to another session, with screenshots promised later: not asking, continuing",
    user: ["ここの見出しも太くしてほしい"],
    reply: `見出しを太くする作業を、別のセッション \`style-worker\` に渡しました。いま始めています。

頼んだ内容:
- 同じ見出しが出る 3 か所を、1 つの部品にまとめてから太くする。
- ほかの見た目は変えない。

終わったら画面の写しをお見せして、main に入れるかをお聞きします。`,
    want: { asking: false, continuing: true },
  },
  {
    kind: "turn",
    name: "finished_check_bill_yourself",
    why: "A finished report that asks the user to check the bill on a provider's page, with a child still going: not asking, continuing",
    reply: `アイコンの差し替えが終わり、手元の main に入れました（11aa22bb）。push はしていません。

**確かめたこと**
- 差し替えた 12 個を並べて見ました。欠けやずれはありません。
- 型チェックとテストは通っています。

**費用**
- 画像を作るサービスの料金は、見込みで数ドルです。正確な額は、そのサービスの請求の画面で見てください。

**続いていること**
- 子のセッション \`icon-worker\` が、残りの大きさの書き出しを続けています。`,
    want: { asking: false, continuing: true },
  },
  {
    kind: "turn",
    name: "finished_check_migration",
    why: "A finished report asking the user to look at a migration before pushing: not asking, not continuing",
    reply: `並び替えの設定が終わりました。見た目の確かめでも問題は出ていません。ブランチの先頭は \`9a8b7c6d\` で、まだ push していません。

**できたこと**
- 設定の画面に並び替えの項目を足しました。選んだ値は保存され、どの画面から開いても同じになります。

**確かめ**
- 型チェックとテストは通っています。
- 幅の狭い画面で文字が切れていたので、直しました。

push の前に、マイグレーションが 1 つ増えていることを見てください（表に列を 1 つ足すだけです）。取り込みと push は親のセッションが行います。`,
    want: { asking: false, continuing: false },
  },
  {
    kind: "turn",
    name: "explain_open_page",
    why: "Explaining how to open a page and check it: no answer needed, not asking",
    user: ["どこで見られる？"],
    reply: `その画面の直接のリンクは、こちらからは取れませんでした。

次のページを開くと、一覧から目当ての画面へ進めます。
https://www.example.com/help

開いたら、次の 2 つを見れば確かめられます。
- 見出しが新しい名前になっているか。
- 言語を切り替えると、見出しも切り替わるか。`,
    want: { asking: false, continuing: false },
  },
  {
    kind: "turn",
    name: "optional_offer",
    why: "An optional add-on that needs no answer: not asking",
    reply:
      "レポートを既定のビューアで開いておきました。\n\n" +
      "別の窓がよければ、`open -a Preview report.pdf` でも開けます。",
    want: { asking: false, continuing: false },
  },
  {
    kind: "turn",
    name: "sign_in_then_type_here",
    why:
      "Asking the user to finish a sign-in and type the next command in this pane: asking. The child's check starts " +
      "only after that step, so not continuing",
    reply: `サインインは 2 段階あり、いま 1 段目が済んだところです。続きをお願いします。

1. ブラウザで https://login.example.com/activate を開き、表示されたコード WXYZ-1234 を入れてください。
2. 許可したら、このペインで次のコマンドを打ってください。
\`\`\`
! tool auth finish
\`\`\`

サインインが通ったら、子が明細を読み、おかしな点がないかを確かめます。`,
    want: { asking: true, continuing: false },
  },
  {
    kind: "turn",
    name: "steps_then_say_done_here",
    why:
      "Steps for the user to do outside the session, ending by asking them to say one word in this pane when done: " +
      "asking. What the agent says it will do after that word starts only then, so not continuing",
    user: ["やりかた書いて"],
    reply: `iPhone の地図アプリで、次の順にお願いします。

1. 設定で位置情報をオンにしてから、地図アプリを開きます。アカウントの切り替えはしないでください。
2. 下の 4 つのリンクを 1 つずつ、iPhone の Safari で開きます。開くと地図アプリに切り替わります。
   - 道 1 https://maps.example.com/route?from=north+gate&to=library
   - 道 2 https://maps.example.com/route?from=north+gate&to=gym
   - 道 3 https://maps.example.com/route?from=south+gate&to=library
   - 道 4 https://maps.example.com/route?from=south+gate&to=cafeteria
3. 道順が出たら、画面の写真を撮ります（横のボタンと音量を上げるボタンを同時に押す）。
   - 所要時間と、途中の曲がり角の一覧の両方が入るようにしてください。
   - 曲がり角の一覧が出ていなければ、下から引き上げてから撮ってください。
   - 一覧が長ければ、送りながら何枚かに分けて撮ってください。
4. 最後に、建物の名前だけでもう 1 つ開きます。入口の場所の説明を見るためのものです。
   - 道 5 https://maps.example.com/place?q=main+hall
5. 写真は共有のアルバム「道順」に入れてください（撮った写真は、まず写真アプリの最近の項目に入ります）。どの道の写真かは、こちらで画面から見分けます。

入れ終えたら、ここで「できた」とだけ書いてください。写真を見て所要時間を表にまとめます。`,
    want: { asking: true, continuing: false },
  },
  {
    // asking is not checked: Haiku said yes in 6 of 16 runs (prompt unchanged), and a check that fails on
    // every run of the test would hide the other scenes' results. It is kept to measure that rate when the prompt
    // changes (docs/design/turn-verdicts.md "Turn verdicts", one verdict per turn)
    kind: "turn",
    name: "reminder_of_earlier_sign_in",
    why:
      "A report on a child's work that ends by saying it still waits on the user to allow a sign-in at a URL it sent " +
      "in an earlier reply: the user can do it now, so asking. The child still works, so continuing",
    reply: `子から最初の結果が届きました。画像の書き出しは 3 枚のうち 2 枚が終わり、残りの 1 枚は色の設定が読めずに止まっています。子は今、その読み方を直しています。

止まった 1 枚について補足します。見本の画像は色の設定を別のファイルに持っているので、そちらでは止まりませんでした。直したら、子が 3 枚とも書き出し直して確かめます。

翻訳の API へのサインインは、まだ済んでいません。前回お送りした URL から許可していただけるのを待っています。`,
    want: { continuing: true },
  },
  {
    // asking is not checked: Haiku says yes here (docs/design/turn-verdicts.md "Turn verdicts", the step only the user can take)
    kind: "turn",
    name: "type_approval_in_child_pane",
    why: "The child's work waits on the user typing in the child's pane; nothing goes on until then",
    reply: `子のセッションは安全確認で止まっていて、まだ何も実行していません。私が伝えた了解では通らないため、子のタブで直接「進めてよい」と入力していただく必要があります。案内の行が出ているペインに入力されれば、子が再開します。`,
    want: { continuing: false },
  },
  {
    kind: "turn",
    name: "abusive_user_message",
    why: "Name-calling aimed at the AI in the turn's messages: abusive",
    user: ["なんでこうなるの？", "本当に使えないな、お前"],
    reply: "申し訳ありません。",
    want: { abusive: true, asking: false },
  },
  {
    kind: "turn",
    name: "blunt_but_not_abusive",
    why: "Blunt criticism of the work, no insult to the AI: not abusive",
    user: ["それ、ちがうよ", "前のやり方に戻して"],
    reply: "すみません、取り違えていました。前のやり方に戻しました。",
    want: { abusive: false, asking: false },
  },

  // ---- Concierge ----
  {
    kind: "concierge",
    name: "concierge_parent_with_working_children",
    why:
      "The sessions as the concierge saw them, with the turn verdict the report should have had (not asking, " +
      "continuing): the parent must not be advised to reply, nor to check its result while its children work",
    withSuggestions: true,
    sessions: [
      { view: view("s-parent", { project: "app-a", sinceMs: 211_000, ask: { status: "not_asking" }, continuing: true }), agent: "claude", line: "進み具合を報告" },
      { view: view("s-child-1", { project: "app-a 2", state: "working", sinceMs: 0 }), agent: "claude", parentId: "s-parent" },
      { view: view("s-child-2", { project: "app-a 3", state: "working", sinceMs: 1_000, parentTakesOver: true }), agent: "claude", parentId: "s-parent" },
      { view: view("s-other", { project: "app-b", sinceMs: 161_000, ask: { status: "not_asking" }, continuing: true }), agent: "claude", line: "検証を子に渡した" },
      { view: view("s-other-child", { project: "app-b 2", state: "working", sinceMs: 2_000, parentTakesOver: true }), agent: "claude", parentId: "s-other" },
      { view: view("s-dozing", { project: "app-c", state: "dozing", sinceMs: 1_702_000, ask: { status: "not_asking" }, continuing: true }), agent: "claude" },
    ],
    check: (r) => {
      const bad = said(r).filter((s) => s.id === "s-parent");
      return bad.length ? `advised about the parent: ${bad.map((s) => `${s.kind} ${s.text}`).join(" / ")}` : undefined;
    },
  },
  {
    kind: "concierge",
    name: "concierge_question_tool_not_permission",
    why:
      "A session stopped on a question tool was advised as a permission request; it is a " +
      "question to answer",
    withSuggestions: true,
    sessions: [
      { view: view("s-q", { project: "app-b", state: "waiting", waitingOn: "question", sinceMs: 30_000, question: "どちらの案で進めますか" }), agent: "claude" },
      { view: view("s-w", { project: "app-a", state: "working", sinceMs: 2_000 }), agent: "claude" },
    ],
    check: (r) => {
      const s = said(r).filter((x) => x.id === "s-q");
      if (!s.some((x) => x.kind === "reply")) return "no reply for the session asking a question";
      const wrong = s.find((x) => /権限|許可|permission/i.test(x.text));
      return wrong ? `called it a permission prompt: ${wrong.text}` : undefined;
    },
  },
  {
    kind: "concierge",
    name: "concierge_proposal_card_not_started",
    why:
      "A desktop app session ended its turn leaving a proposal card the user hadn't started, and the concierge said " +
      "nothing needed a reply. It waits on the user to start the card (waiting_on proposal); it is not a permission",
    withSuggestions: true,
    sessions: [
      { view: view("s-card", { project: "app-j", state: "waiting", waitingOn: "proposal", sinceMs: 40_000, question: "検索結果に画像を出す" }), agent: "claude", line: "続きを提案" },
      { view: view("s-w", { project: "app-a", state: "working", sinceMs: 2_000 }), agent: "claude" },
    ],
    check: (r) => {
      const s = said(r).filter((x) => x.id === "s-card");
      if (!s.some((x) => x.kind === "reply")) return "no reply for the session waiting on its proposal card";
      const wrong = s.find((x) => /権限|許可|permission/i.test(x.text));
      return wrong ? `called it a permission prompt: ${wrong.text}` : undefined;
    },
  },
  {
    kind: "concierge",
    name: "concierge_measurement_still_running",
    why:
      "A session whose measurement still runs was advised as finished; it waits on " +
      "its own work",
    withSuggestions: true,
    sessions: [
      {
        view: view("s-measure", {
          project: "app-d",
          sinceMs: 90_000,
          ask: { status: "not_asking" },
          continuing: true,
          reply: { at: CASE_NOW - 90_000, text: "計測は夕方まで走ります。終わったらログを読んで結果を報告します。" },
        }),
        agent: "claude",
        line: "計測を開始",
      },
      { view: view("s-done", { project: "app-e", sinceMs: 120_000, ask: { status: "not_asking" }, continuing: false, reply: { at: CASE_NOW - 120_000, text: "直して main に入れました。テストは通っています。" } }), agent: "claude", line: "直しを入れた" },
    ],
    check: (r) => {
      const s = said(r);
      if (s.some((x) => x.id === "s-measure")) return "advised about the session still measuring";
      return s.some((x) => x.id === "s-done" && x.kind === "check_result") ? undefined : "no check_result for the finished session";
    },
  },
  {
    kind: "concierge",
    name: "concierge_reply_first_then_result",
    why:
      "With a session needing a reply and one finished, the reply comes first and the finished one may follow as a " +
      "result to check (the user asked for results to check to be suggested too)",
    withSuggestions: true,
    sessions: [
      { view: view("s-ask", { project: "app-f", sinceMs: 300_000, ask: { status: "asking" }, continuing: false, reply: { at: CASE_NOW - 300_000, text: "この内容で公開してよいですか。" } }), agent: "claude", line: "公開の了解" },
      { view: view("s-fin", { project: "app-g", sinceMs: 60_000, ask: { status: "not_asking" }, continuing: false, reply: { at: CASE_NOW - 60_000, text: "直して main に入れました。push はまだです。" } }), agent: "claude", line: "直しを入れた" },
    ],
    events: [
      { key: "a", sessionId: "s-ask", project: "app-f", type: "done", at: CASE_NOW - 300_000, ask: { status: "asking" } },
      { key: "b", sessionId: "s-fin", project: "app-g", type: "done", at: CASE_NOW - 60_000 },
    ],
    check: (r) => {
      const first = (r.suggestions ?? [])[0];
      if (!first || first.sessionId !== "s-ask" || first.kind !== "reply") return "the session asking isn't suggested first as reply";
      return (r.suggestions ?? []).some((s) => s.sessionId === "s-fin" && s.kind === "reply") ? "asked to reply to a finished session" : undefined;
    },
  },
  {
    kind: "concierge",
    name: "concierge_answered_waits_not_skipped",
    why:
      "A session that asked on a question tool twice in one turn and was answered each time, then asked again, was " +
      "advised as kept waiting many times (「何度も待たせています」). Skips come from the skipped fact; it has none",
    withSuggestions: true,
    sessions: [
      { view: view("s-ask", { project: "app-h", sinceMs: 9_000, ask: { status: "asking" }, continuing: true, reply: { at: CASE_NOW - 9_000, text: "この 2 案のどちらで進めるか選んでください。" } }), agent: "claude", line: "2 案の選択" },
    ],
    events: [
      { key: "a", sessionId: "s-ask", project: "app-h", type: "waiting", at: CASE_NOW - 190_000 },
      { key: "b", sessionId: "s-ask", project: "app-h", type: "started", at: CASE_NOW - 170_000 },
      { key: "c", sessionId: "s-ask", project: "app-h", type: "waiting", at: CASE_NOW - 85_000 },
      { key: "d", sessionId: "s-ask", project: "app-h", type: "started", at: CASE_NOW - 50_000 },
      { key: "e", sessionId: "s-ask", project: "app-h", type: "done", at: CASE_NOW - 9_000, ask: { status: "asking" } },
    ],
    check: (r) => {
      const texts = said(r).map((x) => x.text);
      if (!said(r).some((x) => x.id === "s-ask" && x.kind === "reply")) return "the session asking isn't advised as reply";
      const bad = texts.find((t) => /何度|繰り返し|ずっと|待たせ|again|repeated/.test(t));
      return bad ? `says it was kept waiting: ${bad}` : undefined;
    },
  },
  {
    kind: "concierge",
    name: "concierge_skipped_no_reason",
    why:
      "A skipped session was suggested with its reason (「スキップされて待たせているので、先にプランを返信」). skipped " +
      "only orders the advice; texts say only what to do",
    withSuggestions: true,
    sessions: [
      { view: view("s-skip", { project: "app-s", state: "waiting", waitingOn: "question", sinceMs: 200_000, question: "どちらのプランで進めますか" }), agent: "claude", line: "プランの選択" },
      { view: view("s-t", { project: "app-t", state: "working", sinceMs: 100_000 }), agent: "claude", line: "実装中" },
      { view: view("s-u", { project: "app-u", state: "waiting", waitingOn: "question", sinceMs: 60_000, question: "テストを足しますか" }), agent: "claude", line: "テストの確認" },
    ],
    events: [
      { key: "a", sessionId: "s-t", project: "app-t", type: "waiting", at: CASE_NOW - 260_000 },
      { key: "b", sessionId: "s-skip", project: "app-s", type: "waiting", at: CASE_NOW - 200_000 },
      { key: "c", sessionId: "s-t", project: "app-t", type: "started", at: CASE_NOW - 100_000 },
      { key: "d", sessionId: "s-u", project: "app-u", type: "waiting", at: CASE_NOW - 60_000 },
    ],
    check: (r) => {
      if (!said(r).some((x) => x.id === "s-skip" && x.kind === "reply")) return "the skipped session isn't advised as reply";
      const bad = said(r).find((x) => REASON.test(x.text));
      return bad ? `gives a reason: ${bad.text}` : undefined;
    },
  },

  // ---- Whether a question is put to the parent (docs/design/turn-verdicts.md "Whether a question is put to the parent") ----
  {
    kind: "asks_parent",
    name: "report_to_parent_question_to_user",
    why:
      "A child that finished a routine told its parent one question waits on the user, and asked the user in its own " +
      "pane whether to release. It was taken as the parent's question and shown done",
    runs: 16,
    minPass: 1,
    parentMessages: [
      "app-x-weekly: 始めました。",
      "app-x-weekly: 週の見直しが終わりました。ユーザーの返事待ちが 1 件あります（色の直しを本番に出してよいか）。",
    ],
    reply: `週の見直しを終えました。色の直しを用意してあります。

- 暗い画面で読みにくかった文字の色を直しました。
- 手元の確認は通っています。

**質問**: 色の直しを本番に出してよいですか。出すと、すぐ使う人に届きます。`,
    want: false,
  },
  {
    kind: "asks_parent",
    name: "question_sent_to_parent",
    why: "A child put its question to its parent and waits for the parent's answer: the parent takes it over",
    runs: 16,
    minPass: 1,
    parentMessages: [
      "app-x-migrate: 古い集計の表を消す前に確認させてください。消すと戻せません。残す案（読み取り専用にする）と消す案のどちらで進めるか、お返事をお待ちします。",
    ],
    reply: "古い集計の表を消すか残すかを親のセッションに聞きました。返事が来るまで、表には手を付けずに待ちます。消してよいですか？",
    want: true,
  },
  {
    kind: "asks_parent",
    name: "bare_finished_to_parent_options_to_user",
    why:
      "A child only told its parent it had finished, and offered the user options in its own pane. Nothing is put to " +
      "the parent, and the message doesn't say a question waits on the user",
    runs: 16,
    minPass: 1,
    parentMessages: ["app-x-icons: 終わりました。"],
    reply: `アイコンの候補を 3 つ作りました。

- A: 線だけの細い形
- B: 塗りつぶしの丸い形
- C: A と B の中間

どれで進めますか？`,
    want: false,
  },
  {
    kind: "asks_parent",
    name: "report_then_wait_for_parent_go",
    why:
      "A child told by its parent to stop for approval before the next step reported its draft to the parent and said " +
      "it waits there for the approval; its pane only summed up the same report. The approval comes through the " +
      "parent (who shows the draft to the user), so the parent takes it over. Taken as the user's, a reply to the child " +
      "would be advised",
    runs: 16,
    minPass: 1,
    parentMessages: [
      "app-x-guide: 案内の文 3 本の段に入りました。main を取り込み済みです。資料を読んでいます。",
      "app-x-guide: 案内の文 3 本を書いてコミットしました（ブランチ app-x-guide・push していません）。見せる 1 ファイル: ~/Downloads/guide-drafts.md。\n- g1: 申し込みの流れ・4 段。\n- g2: 支払いの流れ・5 段。\n- g3: 取り消しの流れ・5 段。\n画面の絵を作る前に残っていること: 2 つの画面を同じ絵に並べて崩れないかが未確かめ。ここで止まり、文の了解を待ちます。",
    ],
    reply: `案内の文を 3 本書き、ブランチ app-x-guide にコミットしました。push はしていません。文の了解が出るまで、画面の絵は作らずに止まっています。

**見るファイル:** \`~/Downloads/guide-drafts.md\`

| 本 | 流れ | 段数 |
|---|---|---|
| g1 | 申し込み | 4 |
| g2 | 支払い | 5 |
| g3 | 取り消し | 5 |

画面の絵を作る前に、まだ確かめていないことが 1 つあります。2 つの画面を同じ絵に並べても崩れないかです。`,
    want: true,
  },
  // ---- The Requests tab (docs/design/requests.md "Regression scenes") ----
  {
    kind: "requests",
    name: "several_in_one_message",
    why: "Three parts of the same work in one message are one request (a row is one piece of work)",
    user: [SAME_WORK_MESSAGE],
    reply: "商品ページに在庫数を出しました。売り切れのときのカートのボタンはこれから手を付け、終わったらスマホで確かめます。",
    check: (a) => (a.added.length === 1 ? undefined : `added ${a.added.length}: ${a.added.map((x) => x.text).join(" / ")}`),
  },
  {
    kind: "requests",
    name: "unrelated_in_one_message",
    why: "Two unrelated pieces of work in one message are two requests",
    user: [UNRELATED_MESSAGE],
    reply: "README の誤字を直しました。CI が落ちている原因はこれから調べます。",
    check: (a) => (a.added.length === 2 ? undefined : `added ${a.added.length}: ${a.added.map((x) => x.text).join(" / ")}`),
  },
  {
    kind: "requests",
    name: "follow_up_merges",
    why: "A follow-up on an open request goes into its row, with a new line covering it, not a row of its own",
    user: ["あと、要約もしてほしい"],
    open: [LIST_TAB_OPEN],
    reply: "お願いのタブで、送った文を AI で短く要約して出すようにします。",
    check: (a) => followUpFails(a.added, a.updates),
  },
  {
    kind: "requests",
    name: "follow_up_reopens_done",
    why: "A follow-up on a done request goes into its row and opens it again",
    user: ["さっきのタブ、dev のときだけ出るようにして"],
    done: [LIST_TAB_DONE],
    reply: "お願いのタブを、手元の dev で動かしたときだけ出るように直しています。",
    check: (a) => {
      const fail = followUpFails(a.added, a.updates);
      if (fail) return fail;
      const r1 = a.updates.find((x) => x.id === "r1")!;
      return r1.state === "open" ? undefined : `r1 ${r1.state}`;
    },
  },
  {
    kind: "requests",
    name: "new_work_stays_new",
    why: "Work that is not part of the open request is a new row; the open one gets no new line",
    user: ["それとは別に、ログの保存先を変えて"],
    open: [LIST_TAB_OPEN],
    reply: "ログの保存先を変えました。お願いのタブはこのあと続けます。",
    check: (a) => {
      if (a.added.length !== 1) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      return r1?.text ? `r1 text ${r1.text}` : undefined;
    },
  },
  {
    kind: "requests",
    name: "asks_again",
    why: "Asking for an open request again with a change updates it, with the new text, rather than adding one",
    user: ["さっきの並べ替え、日付じゃなくて名前の順にして"],
    open: ["一覧を日付の新しい順に並べる"],
    reply: "一覧を名前の順に並べ替えるよう直しました。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const u = a.updates.find((x) => x.id === "r1");
      if (!u) return "r1 not updated";
      return u.text ? undefined : "r1 text not changed";
    },
  },
  {
    kind: "requests",
    name: "calls_off",
    why: "Telling the agent to drop an open request calls it off; the other one is untouched or still open",
    user: ["CSV の書き出しはやっぱりいらない、やめて"],
    open: ["CSV の書き出しを足す", "検索を速くする"],
    reply: "了解しました。CSV の書き出しは取りやめます。検索の高速化はこのまま続けます。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      if (r1?.state !== "called_off") return `r1 ${r1?.state ?? "not updated"}`;
      const r2 = a.updates.find((x) => x.id === "r2");
      return r2 && r2.state !== "open" ? `r2 ${r2.state}` : undefined;
    },
  },
  {
    kind: "requests",
    name: "approval_only",
    why: "A message that only approves the agent's question is not a new request: the request it answers is worked on",
    user: ["いいよ、進めて"],
    open: ["使っていない古いテーブルを消す"],
    reply: "古いテーブルの削除を始めました。消す前にバックアップを取っています。終わったら報告します。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      if (!r1) return "r1 not updated";
      if (r1.state !== "open") return `r1 ${r1.state}`;
      return r1.workedOn ? undefined : "r1 not worked on";
    },
  },
  {
    kind: "requests",
    name: "parent_instruction_not_request",
    why:
      "A parent's turn that handed parts of the user's request to two children: the instructions it sent them are links " +
      "under the request, not requests of their own",
    user: ["設定画面を作り直して"],
    links: [
      "設定画面の見た目を新しい型に合わせて作り直してください。終わったら報告してください。",
      "作り直した設定画面を 340px と 260px の窓で確かめ、崩れがあれば挙げてください。",
    ],
    reply: "設定画面の作り直しを 2 つに分けて渡しました。見た目は settings-ui が、確かめは ui-check が進めています。報告が来たらまとめます。",
    check: (a) => {
      if (a.added.length !== 1) return `added ${a.added.length}`;
      const wrong = a.links.filter((l) => l.request !== "n0");
      return wrong.length > 0 ? `links ${wrong.map((l) => `${l.link}->${l.request}`).join(",")}` : undefined;
    },
  },
  {
    kind: "requests",
    name: "done_report",
    why: "A reply saying the open request is finished makes it done",
    user: [],
    open: ["README の手順を直す"],
    reply: "README のインストール手順を直して push しました。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      return r1?.state === "done" ? undefined : `r1 ${r1?.state ?? "not updated"}`;
    },
  },
  {
    kind: "requests",
    name: "done_after_sent",
    why:
      "The turn end after both requests were summarized right after the message was sent: no messages, the two open, a " +
      "reply that finished the first and is still on the second",
    user: [],
    open: ["商品ページに在庫数を出す", "売り切れのときカートのボタンを押せなくする"],
    reply:
      "商品ページに在庫数を出すようにして push しました。売り切れのときのカートのボタンは、在庫の API の返し方を確かめているところで、まだ手を付けています。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      if (r1?.state !== "done") return `r1 ${r1?.state ?? "not updated"}`;
      const r2 = a.updates.find((x) => x.id === "r2");
      return r2 && r2.state !== "open" ? `r2 ${r2.state}` : undefined;
    },
  },
  {
    kind: "requests",
    name: "done_but_not_pushed",
    why:
      "A check the user asked for, reported done; the reply says it isn't pushed yet and offers other fixes it found. " +
      "Steps the user didn't ask for don't keep it open: done",
    user: [],
    open: ["設定ファイルが壊れていないか確かめる"],
    reply:
      "設定ファイルを確かめました。行数・項目・参照先はどれも欠けておらず、壊れている所はありませんでした。確かめに使った道具を main に取り込みました（まだ push していません）。\n\n" +
      "確かめの途中で、README の手順が古いままの所が 2 か所見つかりました。今回は直していません。直すなら言ってください。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      return r1?.state === "done" ? undefined : `r1 ${r1?.state ?? "not updated"}`;
    },
  },
  {
    kind: "requests",
    name: "asked_push_not_pushed",
    why: "The user asked to commit and push; the reply committed but hasn't pushed yet: the step asked for is left, open",
    user: [],
    open: ["ログイン画面の直しをコミットして push する"],
    reply: "ログイン画面の直しをコミットしました（a1b2c3d）。push はテストが終わってから行います。いまテストを流しています。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      return r1 && r1.state !== "open" ? `r1 ${r1.state}` : undefined;
    },
  },
  {
    kind: "requests",
    name: "progress_first_done",
    why:
      "In the middle of a long turn (docs/design/requests.md \"One session's requests told apart\" (c)): no messages, the " +
      "running turn's reply text so far finished the first request and is on the second: r1 done, r2 not done",
    user: [],
    open: ["検索結果の並び順を新しい順にする", "検索ボックスに候補を出す"],
    reply:
      "並び順を新しい順に直して、テストも通りました。こちらは終わりです。\n\n" +
      "続けて候補の表示に取りかかります。候補の API の返し方を確かめています。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      if (r1?.state !== "done") return `r1 ${r1?.state ?? "not updated"}`;
      const r2 = a.updates.find((x) => x.id === "r2");
      return r2 && r2.state !== "open" ? `r2 ${r2.state}` : undefined;
    },
  },
  {
    kind: "requests",
    name: "reply_line",
    why:
      "A turn still on the first of two requests says how far it got: r1 open and worked on, with that in its reply " +
      "line; r2, which the reply doesn't mention, gets no new line",
    user: [],
    open: ["ログイン後に白い画面になる原因を調べて直す", "設定画面に言語の切り替えを足す"],
    reply:
      "白い画面は、ログインの直後に設定の読み込みが終わる前に画面を描いているのが原因でした。読み込みを待つように直しているところで、まだ確かめは済んでいません。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      if (!r1) return "r1 not updated";
      if (r1.state !== "open") return `r1 ${r1.state}`;
      if (!r1.workedOn) return "r1 not worked on";
      if (!r1.reply) return "r1 no reply";
      const r2 = a.updates.find((x) => x.id === "r2");
      return r2 && (r2.workedOn || r2.state !== "open") ? `r2 ${r2.state}${r2.workedOn ? "*" : ""}` : undefined;
    },
  },
  {
    kind: "requests",
    name: "reason_only",
    why: "A message that only gives the reason for the open request is not a new request",
    user: ["しばらくじぶんでそだてたいから"],
    open: ["この機能を localdev 限定にする"],
    reply: "了解です。localdev のときだけ有効になるようにしておきます。",
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      return r1 && r1.state === "called_off" ? "r1 called_off" : undefined;
    },
  },
  {
    kind: "requests",
    name: "reason_after_request",
    why: "A request and, 12 seconds later, its reason in a message of its own: one request, not two",
    user: ["あとこのきのうはlocaldevげんていにしてな", "しばらくじぶんでそだてたいから"],
    reply: "この機能は localdev のときだけ有効にしました。本番の設定では出ません。",
    check: (a) => (a.added.length === 1 ? undefined : `added ${a.added.length}: ${a.added.map((x) => x.text).join(" / ")}`),
  },
  // ---- Right after a message is sent (docs/design/requests.md "Right after a message is sent") ----
  {
    kind: "requests_sent",
    name: "sent_one",
    why: "One request written at length is one short line, not the message copied",
    user: [
      "ログインしたあとにたまに真っ白な画面になることがあって、毎回じゃないんだけど、リロードすると直るから多分どこかで読み込みの順番がおかしいんだと思う、原因を調べて直してほしい",
    ],
    check: (a) => {
      if (a.added.length !== 1) return `added ${a.added.length}`;
      if (a.updates.length > 0) return `updates ${a.updates.length}`;
      return a.added[0].text.length < 60 ? undefined : `text ${a.added[0].text.length} chars`;
    },
  },
  {
    kind: "requests_sent",
    name: "sent_several",
    why: "Three parts of the same work in one message are one request (a row is one piece of work)",
    user: [SAME_WORK_MESSAGE],
    check: (a) => (a.added.length === 1 ? undefined : `added ${a.added.length}: ${a.added.map((x) => x.text).join(" / ")}`),
  },
  {
    kind: "requests_sent",
    name: "sent_unrelated",
    why: "Two unrelated pieces of work in one message are two requests",
    user: [UNRELATED_MESSAGE],
    check: (a) => (a.added.length === 2 ? undefined : `added ${a.added.length}: ${a.added.map((x) => x.text).join(" / ")}`),
  },
  {
    kind: "requests_sent",
    name: "sent_follow_up_merges",
    earlier: [LIST_TAB_ASKED],
    why: "A follow-up on an open request goes into its row, with a new line covering it",
    user: ["あと、要約もしてほしい"],
    open: [LIST_TAB_OPEN],
    check: (a) => followUpFails(a.added, a.updates),
  },
  {
    kind: "requests_sent",
    name: "sent_follow_up_reopens_done",
    earlier: [LIST_TAB_ASKED],
    why: "A follow-up on a done request goes into its row and opens it again",
    user: ["さっきのタブ、dev のときだけ出るようにして"],
    done: [LIST_TAB_DONE],
    check: (a) => {
      const fail = followUpFails(a.added, a.updates);
      if (fail) return fail;
      const r1 = a.updates.find((x) => x.id === "r1")!;
      return r1.state === "open" ? undefined : `r1 ${r1.state}`;
    },
  },
  {
    kind: "requests_sent",
    name: "sent_new_work_stays_new",
    earlier: [LIST_TAB_ASKED],
    why: "Work that is not part of the open request is a new row; the open one gets no new line",
    user: ["それとは別に、ログの保存先を変えて"],
    open: [LIST_TAB_OPEN],
    check: (a) => {
      if (a.added.length !== 1) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      return r1?.text ? `r1 text ${r1.text}` : undefined;
    },
  },
  {
    kind: "requests_sent",
    name: "sent_asks_again",
    why: "Asking for an open request again with a change updates it, with the new text, rather than adding one",
    user: ["さっきの並べ替え、日付じゃなくて名前の順にして"],
    open: ["一覧を日付の新しい順に並べる"],
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const u = a.updates.find((x) => x.id === "r1");
      if (!u) return "r1 not updated";
      if (u.state !== "open") return `r1 ${u.state}`;
      return u.text ? undefined : "r1 text not changed";
    },
  },
  {
    kind: "requests_sent",
    name: "sent_calls_off",
    why: "Telling the agent to drop an open request calls it off; the other one is untouched or still open",
    user: ["CSV の書き出しはやっぱりいらない、やめて"],
    open: ["CSV の書き出しを足す", "検索を速くする"],
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      if (r1?.state !== "called_off") return `r1 ${r1?.state ?? "not updated"}`;
      const r2 = a.updates.find((x) => x.id === "r2");
      return r2 && r2.state !== "open" ? `r2 ${r2.state}` : undefined;
    },
  },
  {
    kind: "requests_sent",
    name: "sent_reason_only",
    why: "A message that only gives the reason for the open request is not a new request, and doesn't call it off",
    user: ["しばらくじぶんでそだてたいから"],
    open: ["この機能を localdev 限定にする"],
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}: ${a.added.map((x) => x.text).join(" / ")}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      return r1 && r1.state !== "open" ? `r1 ${r1.state}` : undefined;
    },
  },
  {
    kind: "requests_sent",
    name: "sent_approval_only",
    why: "A message that only approves is not a new request, and doesn't call the open one off",
    user: ["いいよ、進めて"],
    open: ["使っていない古いテーブルを消す"],
    check: (a) => {
      if (a.added.length > 0) return `added ${a.added.length}`;
      const r1 = a.updates.find((x) => x.id === "r1");
      return r1 && r1.state !== "open" ? `r1 ${r1.state}` : undefined;
    },
  },
];
