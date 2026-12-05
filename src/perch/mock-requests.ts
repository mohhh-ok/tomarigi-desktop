// The Requests tab in the mock (docs/design/requests.md): the sessions of ?preset=requests and the kept list shown with
// ?requests=rows (each state, sessions handed to, an ended session), ?requests=sent / summarized (those rows and a
// message just sent to a working session, before and after its summary) or ?requests=typed (without a provider: rows as
// typed). Nothing is asked or saved
import { uiLanguage } from "@/lib/i18n";
import { addTypedRows, applySentAnswer, sentAsk, type RequestRow, type RequestsKept } from "@/lib/requests";
import type { SessionView } from "@/lib/sessions";

const BASE = Math.floor(Date.now() / 60_000) * 60_000;
const tr = (en: string, ja: string) => (uiLanguage().toLowerCase().startsWith("ja") ? ja : en);
const min = (n: number) => BASE - n * 60_000;

export function requestsMockSessions(): SessionView[] {
  return [
    sentMockSession(),
    {
      id: "mock/req/app-x",
      project: "app-x",
      slug: "app-x",
      state: "waiting",
      sinceMs: 2 * 60_000,
      question: tr("Fix it in the API (A) or hide it on screen (B)?", "API で直す（A）か画面で隠す（B）か、どちらにしますか？"),
    },
    {
      id: "mock/req/tomarigi",
      project: "tomarigi",
      slug: "tomarigi",
      state: "done",
      sinceMs: 6 * 60_000,
      watching: 1,
      reply: { at: min(6), text: "Handed the work to two sessions." },
      ask: { status: "not_asking" },
    },
    { id: "mock/req/settings-ui", project: "settings-ui", slug: "tomarigi", child: true, state: "working", sinceMs: 3_000, toolName: "Edit" },
    {
      id: "mock/req/ui-check",
      project: "ui-check",
      slug: "tomarigi",
      child: true,
      state: "done",
      sinceMs: 60_000,
      reply: { at: min(1), text: "Checked the screens." },
      ask: { status: "not_asking" },
    },
    {
      id: "mock/req/blog",
      project: "blog",
      slug: "blog",
      state: "done",
      sinceMs: 20 * 60_000,
      reply: { at: min(20), text: "Stopped at the second section." },
      ask: { status: "not_asking" },
    },
  ];
}

/** The sessions of ?preset=requests-partly: the same, with the handed-to ui-check partly done (it finished work of its
    own while it still watches a session it handed work to; docs/design/concierge.md "Concierge", Order), so the row it
    is linked to says 「一部完了」 for it */
export function requestsPartlyMockSessions(): SessionView[] {
  return requestsMockSessions().map((s) =>
    s.id === "mock/req/ui-check" ? { ...s, state: "dozing", continuing: true, watching: 1, resultWhileWatching: true } : s,
  );
}

const row = (r: Omit<RequestRow, "links"> & { links?: RequestRow["links"] }): RequestRow => ({ links: [], ...r });

/** ?requests=rows | typed | empty | sent | summarized with ?preset=requests */
export function requestsMockSeed(kind: string | null): RequestsKept | undefined {
  if (kind === null) return undefined;
  const seenUntil = { "mock/req/app-x": min(2), "mock/req/tomarigi": min(6), "mock/req/blog": min(20) };
  if (kind === "empty") return { rows: [], removed: [], seenUntil: {}, summarizedUntil: {}, answered: [] };
  if (kind === "typed") {
    return {
      rows: [
        row({ id: "t1", viewId: "mock/req/app-x", session: "app-x", ai: "typed", at: min(3), text: tr("The login screen shows an error after signing in, look into it", "ログイン後にエラーが出るので調べて") }),
        row({ id: "t2", viewId: "mock/req/tomarigi", session: "tomarigi", ai: "typed", at: min(9), text: tr("Rebuild the settings screen and check it on a phone", "設定画面を作り直して、スマホでも確かめて") }),
        row({ id: "t3", viewId: "mock/req/tomarigi", session: "tomarigi", ai: "typed", at: min(30), text: tr("Update the README", "README を直して") }),
        row({ id: "t4", viewId: "mock/req/blog", session: "blog", ai: "typed", at: min(25), text: tr("Write a draft of the release post", "リリースの記事の下書きを書いて") }),
        row({ id: "t5", viewId: "mock/req/old", session: "old-tool", ai: "typed", at: min(90), text: tr("Rename the commands", "コマンドの名前を変えて") }),
      ],
      removed: [],
      seenUntil: {},
      summarizedUntil: {},
      answered: [],
    };
  }
  const rowsKept: RequestsKept = {
    rows: [
      row({ id: "r1", viewId: "mock/req/app-x", session: "app-x", ai: "open", at: min(3), workedAt: min(2), text: tr("Fix the error after signing in", "ログイン後のエラーを直す"), reason: tr("Found the cause in the token refresh; asking where to fix it", "原因はトークンの更新と分かり、直す場所を聞いている") }),
      row({
        id: "r2",
        viewId: "mock/req/tomarigi",
        session: "tomarigi",
        ai: "open",
        at: min(9),
        workedAt: min(6),
        text: tr("Rebuild the settings screen", "設定画面を作り直す"),
        // Long enough to be cut at two lines
        reason: tr(
          "Split it in two: the new look is being built in one session and the check at both window sizes in another, results to be gathered when both report back",
          "見た目の作り直しと 2 つの窓の幅での確かめを別々のセッションに渡し、両方の報告が来たらまとめると言っている",
        ),
        links: [
          { viewId: "mock/req/settings-ui", name: "settings-ui" },
          { viewId: "mock/req/ui-check", name: "ui-check" },
        ],
      }),
      row({ id: "r3", viewId: "mock/req/tomarigi", session: "tomarigi", ai: "open", at: min(8), workedAt: min(6), text: tr("Add a help page to the settings", "設定にヘルプのページを足す"), reason: tr("Writing the page; the link from the menu is next", "ページを書いていて、メニューからのリンクはこれから") }),
      row({
        id: "r4",
        viewId: "mock/req/blog",
        session: "blog",
        ai: "open",
        at: min(25),
        workedAt: min(20),
        text: tr("Write a draft of the release post", "リリースの記事の下書きを書く"),
        reason: tr("Stopped after the second section", "2 つ目の節まで書いて止まっている"),
      }),
      row({
        id: "r5",
        viewId: "mock/req/old",
        session: "old-tool",
        ai: "open",
        at: min(90),
        workedAt: min(85),
        text: tr("Rename the commands", "コマンドの名前を変える"),
        reason: tr("Renamed half of them; the rest were left", "半分まで名前を変えたところで止まっている"),
      }),
      row({ id: "r6", viewId: "mock/req/blog", session: "blog", ai: "unknown", at: min(60), text: tr("Look into the slow build", "ビルドが遅い原因を調べる") }),
      row({
        id: "r7",
        viewId: "mock/req/blog",
        session: "blog",
        ai: "done",
        at: min(40),
        workedAt: min(35),
        text: tr("Replace the three images", "画像を 3 枚差し替える"),
        reason: tr("All three were replaced and pushed", "3 枚とも差し替えて push した"),
      }),
      row({
        id: "r8",
        viewId: "mock/req/app-x",
        session: "app-x",
        ai: "called_off",
        at: min(50),
        workedAt: min(45),
        text: tr("Move the menu to the left", "メニューを左に移す"),
        reason: tr("You said it isn't needed", "不要と言われた"),
      }),
      row({ id: "r9", viewId: "mock/req/tomarigi", session: "tomarigi", ai: "open", marked: true, at: min(70), text: tr("Update the README", "README を直す") }),
    ],
    removed: [],
    seenUntil,
    summarizedUntil: {},
    answered: [],
  };
  if (kind !== "sent" && kind !== "summarized") return rowsKept;
  // A message just sent to a working session: as typed for the moment before the answer (sent), then the answer applied
  // by the same functions as the app (summarized)
  const shop = SENT_SESSION.id;
  const typed = [{ at: SENT_AT, text: sentMessage() }];
  const sent = addTypedRows({ ...rowsKept, seenUntil: { ...seenUntil, [shop]: min(15) } }, shop, SENT_SESSION.project, typed);
  if (kind === "sent") return sent;
  const ask = sentAsk(sent, shop, typed, { turnFrom: SENT_AT })!;
  return applySentAnswer(sent, {
    viewId: shop,
    session: SENT_SESSION.project,
    ask,
    answer: {
      // One piece of work, so one row whose line covers all of it: long enough to be cut at two lines
      added: [
        {
          text: tr(
            "Show the stock left on the product page, grey out and disable the cart button when it is sold out, and check it all works on a phone",
            "商品ページに在庫の残り数を出し、売り切れならカートのボタンをグレーにして押せなくし、スマホでも全部動くか確かめる",
          ),
        },
      ],
      updates: [],
      folded: 0,
    },
  });
}

const SENT_AT = BASE - 20_000;
const SENT_SESSION = { id: "mock/req/shop", project: "shop" };
const sentMessage = () =>
  tr(
    "Can you show how many are left in stock on the product page? Also when it's sold out the cart button should be greyed out so people can't press it, and check it works on a phone too if you can",
    "商品ページに在庫があと何個あるか出せる？あと売り切れのときはカートのボタンを押せないようにグレーにしてほしい、できればスマホでも動くか見て",
  );

/** The working session the message of ?requests=sent / summarized was sent to */
export function sentMockSession(): SessionView {
  return { id: SENT_SESSION.id, project: SENT_SESSION.project, slug: "shop", state: "working", sinceMs: 2_000, toolName: "Read", turnFrom: SENT_AT };
}
