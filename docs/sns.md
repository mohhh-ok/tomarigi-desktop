# SNS

## 固定タグ
- #TomarigiDesktop — 製品名。毎回付ける。#tomarigi だけだと同名のイベントやカフェの投稿と混ざる（ユーザー発言）。ハイフンは X のタグで切れるので使えない。アンダースコアではなく単語の頭を大文字にする形（ユーザーの判断「おkそれで」。打ち間違えても同じタグにまとまる・読み上げで単語が分かれる、は Claude が挙げた理由）

## 話題タグ
- #ClaudeCode — Claude Code のセッションの見え方・連携に関わる更新のとき
- #Codex — Codex 対応に関わる更新のときと、Codex を含むどのエージェントのセッションにも効く更新（見え方・連携）のとき。#ClaudeCode と同じ条件で付け、片方だけにしない（ユーザー発言「codexもつけるようにして。けんさくりゅうにゅうみこみ」）

## 文面
- 更新の告知でも、毎回まず「どういうアプリか」を書いてから更新内容を書く。知名度が無く、初めて見る人が多いため（ユーザー発言「ちめいどがないから、まずどういうあぷりかのせつめいもほしいんだよ。じかいから。るーるにかいておいて」）。説明の元は README.ja.md 冒頭の一文で、毎回 README から取り直す（対応するエージェントと OS が増えていくため。エージェントは全部並べず数個と「など」にする。説明は「どういうアプリか」の 1 文だけにし、鳥を押すとペインへ飛ぶなどの機能は毎回は書かない（ユーザー発言「これもいちいちまいかいかかんでいいねん」）。全部並べたら「ながいねんか」と言われた。Claude Code / Codex だけと書いたら、ユーザーに「claude code,codexだけじゃないねんか」と指摘された）
- 投稿するアカウントは X Premium なので、280 字の制限は無い（ユーザー発言「premiumやからもじすうせいげんはないで」）。ただしタグは文面の途中に入れ、文末にまとめて付けない。文字数の制限の外にあるタグは X に認識されないため（ユーザー発言「ハッシュタグはぶんしょうのとちゅうにいれてな。文字数制限の外のハッシュタグは認識されないから」）。それでも更新を全部は書かず、版ごとにも分けない。冒頭に最新の版番号を書き、使う人に見える大きい変化だけを数個の箇条書きにする（ユーザー発言「ばーじょんばんごうもいれてな」「いや、ぜんぶかかないで。ばーじょんごとにかくのはやめて」）
- 文の先頭には Claude Code・Codex などのエージェント名を置き、Tomarigi を前面に出さない。読む人が知っているのはエージェントのほうなので、そこから入る（ユーザー発言「ついーとぶんは、tomarigiをぜんめんにだすんじゃなく、claudecodeとかをぶんしょうのせんとうにおくようにしろよ」。理由の文は Claude の推測）
- 「<エージェント名> 向けに、Tomarigi を更新しました」の書き出しは使わない（ユーザー発言「このかきかたやめて＞Claude Code・Codex 向けに、Tomarigi を更新しました」）。代わりに、エージェント名から始まるアプリの説明の 1 文で書き出し、その文で更新したことも言う（Claude の判断）

## 画像
- 告知のたびに新しい画像を用意する。README のギャラリーや前回の画像を使い回さない（ユーザー発言「そうじゃなく毎回あたらしくがぞうをよういしてほしい」）
- 写すのは、その告知で書く更新の画面（ユーザーの選択「更新した所のスクショ」）。例: 「返事待ち」と出るようになった版なら、「返事待ち」と出ている鳥
- 撮り方は README のギャラリーと同じく、モックで更新後の画面を再現し、`scripts/gallery/shoot.mjs` の舞台（デスクトップの背景にモックの窓を重ねる）で撮る。X のタイムラインで切れない横長（16:9）にし、`~/Downloads` に置く（Claude の判断）
- 告知文に箇条書きが複数あれば、いちばん大きい変化を 1 枚に写す（Claude の判断）
- 詳細設計（Claude の判断）:
  - 道具は `scripts/gallery/tweet.mjs <場面のファイル>`。告知の画像のために作った物（場面のファイル・足したモック・図）はコミットしない（ユーザー発言「ツイート画像はこみっとしなくていいよ」）。場面のファイルは `/tmp/tomarigi-desktop/` に書いて道具に渡し、モックや図を足すなら作業用の worktree の中だけで足して撮り、取り込まずに捨てる。`shoot.mjs` の場面の一覧（ギャラリー）には足さない。`scripts/gallery/tweet/v0.19.6.json` が書き方の見本
  - 場面のファイルの中身は `shoot.mjs` の SCENES の 1 件と同じ項目（`query`・`win`・`size`・`fade`・`fit`・`ready`・`positions`）に、`version`（ファイル名に入れる）と `langs`（既定 `["ja"]`。告知文が日本語なので）を足したもの。`size` は 16:9 にし、16:9 でなければ道具が止まる。画像の幅は舞台の大きさによらず 2400px なので、舞台を小さくするほど窓が大きく写る（v0.19.6 は 560×315 CSS px）
  - 1 枚の撮り方（舞台の HTML を返す・モックを返す・鳥の位置を保存して読み直す・ready を待つ・「ホバーまで薄く」の休みにする・コンシェルジュのタブの大きさに窓を合わせる・3 秒待って撮る）は `shoot.mjs` から `scripts/gallery/shot.mjs` の `shootScene` に切り出し、ギャラリーと告知の両方がそれを呼ぶ。ギャラリーの出来上がりは変えない
  - 出力は `~/Downloads/tomarigi-<版>-tweet-<言語>.png`（PNG。X に WebP より確実に上がる）。`OUT=<ディレクトリ>` で出し先を替えられる。`docs/images` の下には書かない（道具が止まる）。大きさは 2400×1350
  - X のタイムラインでは画像が横 500px 前後に縮むので、道具は幅 500px に縮めた写しも `/tmp/tomarigi-desktop/tomarigi-<版>-tweet-<言語>-500.png` に出す。その写しで、選んだ変化の字が読めることを確かめる。読めなければ舞台を小さくする・変化の所だけが出るモックの指定にする（v0.19.6 は `conciergeSuggestions=none` でおすすめ欄を外し、状態の行だけにした）・窓の位置を寄せる
  - 流し方は `shoot.mjs` と同じ（`bun run dev:web` か `DIST=`、`PLAYWRIGHT=`。tools/README.md「Playwright」）:
    `PLAYWRIGHT=/tmp/pw/node_modules/playwright node scripts/gallery/tweet.mjs /tmp/tomarigi-desktop/tweet-<版>.json`
  - 毎回の手順: (1) `git describe --tags --abbrev=0` の版と前のタグとの差分から、告知に書く一番大きい変化を選ぶ (2) その画面が出るモックの preset（`src/perch/mock-presets.ts`）を探し、無ければ作業用の worktree の中で足す (3) 見本の場面のファイルを `/tmp/tomarigi-desktop/` に写して `query`・`win`・`ready` を替える (4) 撮って、画像と 500px の写しを開いて、変化が写って読めるか、窓の札（tomarigi・コンシェルジュ）がターミナルの字や縁をまたいでいないか、吹き出しが切れていないかを見る

## リンク
- 告知に貼るのはダウンロードページ: https://moh-tech.net/tomarigi/desktop/ （ユーザー発言「リンクはだうんろーどぺーじにして」）
- GitHub Releases: https://github.com/mohhh-ok/tomarigi-desktop/releases

## 最後に告知した版
- v0.34.0 — 次の告知はこの版からの差分を書く。投稿したら書き換える。リリースのたびに告知するとは限らないので、1 つ前のタグからの差分にしない（ユーザー発言「v.023.0 がこのまえのさいしゅうついーと」）

## 見本
- ユーザーが直した v0.14.2 の告知文。形はこれに合わせる。ただし 1 行目の「〜向けに、Tomarigi を更新しました」と次の「Tomarigi は、〜」の段落は合わせず、「文面」の決まりのとおり、エージェント名から始まる説明の 1 文にまとめる（ユーザーは文面を直しただけで、次の決まりは Claude の案との差から Claude が読み取ったもの: 文末に句点なし、箇条書きの主語は「Tomarigi」で「鳥」と書かない、変化の核だけ）。タグは見本の文末の位置に合わせず、文面の途中に入れる（上の「文面」）。Claude の案は「Claude Code を使っている人向けに」「鳥を押すと」「コンシェルジュも返事を勧めます」と補足が多かった

```
Claude のデスクトップアプリ向けに、Tomarigi を更新しました

Tomarigi は、Claude Code や Codex などの AI コーディングエージェントのセッションを、常に手前に出る窓の中の鳥として見守るデスクトップアプリです

v0.14.2
・Tomarigi から Claude デスクトップアプリセッションを開けるように
・Claude が質問して返事を待っているときは、Tomarigiに「返事待ち」と出ます（これまでは「完了」でした）

https://moh-tech.net/tomarigi/desktop/
#TomarigiDesktop #ClaudeCode #Codex
```

## Claude の Discord で紹介する（#built-with-claude）
- 上の「文面」「画像」「リンク」「タグ」の決まりは X の告知のもので、この投稿には当てない（Claude の判断）
- 画像を添えて 1 回だけ投稿する（画像を添えるのはユーザーの判断。1 回だけは Claude の案）。投稿はユーザーが行う。進み具合は issue で管理する
- サーバー全体では宣伝が禁止（1 回目は警告、2 回目は追放）。サーバーには作品を出せるチャンネルがほかにもあるが、この紹介文は #built-with-claude だけに出す（Claude の判断）。画像は Hobbyist の段階から貼れる（参加から 7 日以上と、参加して貯まるポイント）
- チャンネルの決まり: Claude で作った物か Claude に関わる物、何を作ったか・何をする物か・Claude がどう役に立ったかを書く、無料で試せる（有料の機能はあってよい）、宣伝の言葉は控えめ、ダウンロードする物は安全面の注意と触れるデータ・資格情報を書く、アフィリエイトや作品を紹介する外部ページへのリンクは不可。投稿の直前に、固定された「Rules for Posting in #Built-With-Claude」を読み直す
- リンクは GitHub だけにする。ダウンロードページは外部の紹介ページと取られうるため（Claude の判断）
- 主役はコンシェルジュと報告にする（ユーザー発言「こしぇるじゅとtomarigireportが、今の主力」）
- 画像: `docs/images/gallery-4-concierge-en.webp` と `docs/images/gallery-5-report-en.webp`。タグ: Open Source・Utility（Claude の判断）
- ほかのチャンネル（2026-12-26 に見た様子）: #built-with-claude・#agent-skills・#mods-and-workflows は紹介を並べる場所で、多くの投稿は返信が 0〜3 件。#projects-discussion は作りかけの物も見せてよい会話の場所。#claude-code-lounge は雑談で、宣伝はしない。日本語のチャンネル（🇯🇵-日本語）もあるが、中は未確認
- 紹介の投稿だけに頼らず、複数のセッションを動かす人として雑談に参加し、Tomarigi のリンクは聞かれたときに出す（Claude の案。ユーザーは有機的にやる方向を考えている）。書き込みはユーザーが行う。Discord は人のアカウントの自動操作を禁じている
- 本文は 2,000 字まで。投稿の前に、機能・対応エージェント・Windows と Linux の確認状況を README と照らし直す。報告の秘密の値の欄（入れた値を `.env` などに書き込む）を「Data and security」に足すかも決める

題名:

```
Tomarigi: an open source desktop app that shows which Claude Code session needs you next
```

本文:

```
**What I built**
Tomarigi (Japanese for "perch"), a free, open source (MIT) desktop app for working with several Claude Code sessions at once. I made it because managing them all was getting hard.

**What it does**
Each session is a small bird on your screen, so you can see which ones are working, done, or waiting for you. These are the two features I use the most:
- **Concierge:** a little owl that looks at all your sessions and suggests what to do next, like "approve the plan so the work can go on". Click a suggestion to jump to that session's terminal.
- **Reports:** instead of a long reply in the terminal, Claude can send a report that opens in its own window, with images and even video. You can comment on any text you select, and all your comments go back to Claude in one go. You turn this on in the settings, which adds a skill to Claude Code.

Reports also work with Codex. The birds and the Concierge work with Codex, Gemini CLI, OpenCode and a few others.

**How Claude helped**
Claude Code wrote most of the code. I decide what the app should do, use it every day, and tell Claude what feels wrong.

**Data and security**
- It reads the session files on your computer, which contain your conversations
- The birds and Reports work without a key. The Concierge needs your own OpenAI or Anthropic key, or a local model. With a cloud key, text from your sessions is sent to that provider
- API keys are kept in your system's key store (Keychain on a Mac)
- No telemetry. It checks GitHub for updates, and you can turn that off
- To jump to a session, Tomarigi has to control your terminal app, so macOS will ask you to allow it
- The Mac build is signed and notarized. The Windows installer isn't signed, and I haven't tested the Windows and Linux builds on real machines yet
- It's a personal project with no warranty

Source and downloads: https://github.com/mohhh-ok/tomarigi-desktop

How do you keep up with several sessions at once? I'd love to hear what you think.
```
