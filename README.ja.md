# Tomarigi

このリポジトリでは、Tomarigi のほかに [Hatobumi](https://moh-tech.net/hatobumi/) も作っています。Hatobumi は、Claude Code と Codex から届く報告を読んで、コメントを返すことに絞ったアプリです。Tomarigi のように、セッションを鳥の姿で見せることはしません。以下は Tomarigi の説明です。

AI コーディングエージェント（Claude Code・Codex・Qwen Code・GitHub Copilot CLI・Gemini CLI・OpenCode・Cursor CLI・Sakana Code、macOS では ChatGPT の dot）のセッションを、常に手前に出る窓の中の鳥として見守るデスクトップアプリです（macOS・Windows・Linux 向け。Windows と Linux 向けのビルドはまだ実機で確かめていません。下記参照）。セッションごとに 1 羽の鳥が「にわ」にいて、どれが作業中で、どれがあなたの返事を待っていて、どれが終わったかがひと目で分かります。鳥を押すと、そのセッションが動いているターミナルのペインへ飛びます。

| | |
|---|---|
| <img src="docs/images/gallery-1-garden-ja.webp" alt="作業の邪魔をせず、どのセッションがあなたを待っているかがひと目で分かる" /><br>作業の邪魔をせず、どのセッションがあなたを待っているかがひと目で分かる | <img src="docs/images/gallery-2-perch-ja.webp" alt="止まり木: セッションが多くても、1 つの一覧で状態と要約が読める。別のセッションに任せた仕事は下に字下げで並ぶ" /><br>止まり木: セッションが多くても、1 つの一覧で状態と要約が読める。別のセッションに任せた仕事は下に字下げで並ぶ |
| <img src="docs/images/gallery-3-activity-ja.webp" alt="最近の動き: 終わったもの・返事待ちになったものが新しい順に並び、見逃したものを後から探せる" /><br>最近の動き: 終わったもの・返事待ちになったものが新しい順に並び、見逃したものを後から探せる | <img src="docs/images/gallery-4-concierge-ja.webp" alt="コンシェルジュ: フクロウが次にやることを 1 か所にまとめ、おすすめを先頭に出す" /><br>コンシェルジュ: フクロウが次にやることを 1 か所にまとめ、おすすめを先頭に出す |
| <img src="docs/images/gallery-5-report-ja.webp" alt="報告: 届いた報告は窓の左に並ぶ。選んだ報告の文にコメントを付けて、まとめて返す" /><br>報告: 届いた報告は窓の左に並ぶ。選んだ報告の文にコメントを付けて、まとめて返す | |

> [!IMPORTANT]
> **怒りマーク: AI にきつく当たったら知らせます。** 要約に使う AI（OpenAI、Anthropic、ローカルのモデル）を設定していると、ターンが終わるたびに、そのターンに送ったメッセージが AI への暴言かどうかを吹き出しの要約と同じ問い合わせで判定し、暴言らしいときはそのセッションの鳥に怒りマークが付きます。マークは次のターンの判定まで残ります。
> Anthropic は [2026 年の利用規約改定](https://www.anthropic.com/news/2026-usage-policy-update)（2026 年 11 月 12 日施行）で、Claude への理由のない暴言や残酷な扱いを続けることを禁止しました。Claude.ai と Claude Code では、暴言を続けるユーザーとの会話を Claude が終わらせることがあります。怒りマークは 1 ターンごとの判定で、規約違反かどうかを判定するものではありません。

## 機能

- 浮遊窓の「にわ」では、鳥と吹き出しと「tomarigi」のハンドルだけが見え、それ以外の場所のクリックは下の窓に届きます。ハンドルを押すと窓全体が出て、ドラッグすると窓が動きます
- アイコンセット: 鳥・小人・ネコ・ロボット・カエルから、プロジェクトごとに選べます
- エージェント側のフックや設定の変更は要りません。各エージェントのセッションのファイル（`~/.claude/projects`・`~/.codex/sessions`・`~/.qwen/projects`・`~/.copilot/session-state`・`~/.gemini/tmp`・`~/.local/share/opencode`・`~/.cursor/projects`・Sakana Code の `~/.sakana/sessions.db` と各プロジェクトの `.sakana/sessions`、ChatGPT アプリのログ `~/Library/Logs/com.openai.codex`）を読むだけです。Sakana Code のデータベースは読み取り専用で開きます
- API キーは任意（BYOK）です。OpenAI か Anthropic のキー、またはキーの代わりに Ollama や LM Studio など OpenAI 互換のサーバーで動くローカルのモデルを使います。ターンが終わるたびに 2 回の問い合わせで、ターンを要約する吹き出しを出し、文章で聞かれた質問（「?」）と、そのターンのあなたの発言にある AI への暴言（怒りマーク）を見分けます。2 回目は質問かどうかを確かめ直し、報告を質問と取り違えないようにします。どちらにも送るのは、最後の応答と、そのターンのあなた自身の発言です。TypeSafe（Jev）は使わなくなりました。保存済みの TypeSafe のキーは、設定に削除だけの行として出ます。読み上げは OS の音声合成を使うので、キーは要りません。手元や LAN で動く TTS サーバーも使えます。OpenAI 互換（Kokoro-FastAPI、mlx-audio など）か VOICEVOX 互換（VOICEVOX、AivisSpeech など）を、設定の「読み上げの声」で選びます。サーバーが 5 秒以内に答えないときは、その読み上げを OS の音声で読みます。VOICEVOX 互換のサーバーは日本語だけを読みます
- 報告: Claude Code と Codex が、画像・動画・音声も入る Markdown の報告を送ってきます。文にコメントを付けて、まとめて返せます。届いた報告は 1 つの窓に並びます（下の「エージェントからの報告」）

## インストール

**[ダウンロードページ](https://moh-tech.net/tomarigi/desktop/)** を開くと、使っている OS 用のファイルがそのまま落とせます。直接落とすなら、どれも最新版です:

- macOS（Apple Silicon と Intel）: [Tomarigi-macOS.dmg](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-macOS.dmg)
- Windows 10 / 11（x64）: [Tomarigi-Windows-setup.exe](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-Windows-setup.exe)
- Linux（x64）: [Tomarigi-Linux.deb](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-Linux.deb)（Debian・Ubuntu など）か [Tomarigi-Linux.AppImage](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-Linux.AppImage)
- VS Code・Cursor の拡張（下記）: [Tomarigi-VSCode.vsix](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-VSCode.vsix)

[Releases](https://github.com/mohhh-ok/tomarigi-desktop/releases) には同じファイルが版付きの名前でもあります。`.sig`・`latest.json`・`latest-hatobumi.json`・`.app.tar.gz` はアプリの自動更新が使うファイルです。

動作環境: macOS 13.3 以降、Windows 10 / 11（x64）、Linux（x64、X11。Wayland では Xwayland 経由で動きます）。Windows と Linux 向けのビルドは v0.7.0 から Releases に置いています（v0.6.0 までは macOS 版だけです）。まだ実機では確かめていません。

設定: 窓の上の ⚙、メニューバーのメニューの「設定…」、または Cmd+,（Windows / Linux では Ctrl+,）で設定ウィンドウが開きます。左に項目が並ぶ専用の窓です。変えた値は浮遊窓にもすぐ効きます。

既定では起動時と 6 時間ごとにアップデートを確認します。設定の「アップデート」で自動確認をオフにしても、設定とメニューバーのメニューから手動で確認・更新できます。新しい版が出ていればメニューバーのメニューと設定（アップデート）に「v<バージョン> に更新」が出ます。押すとダウンロード・インストールして再起動します。v0.9.0 より前の版は自分で更新できないので、一度だけ Releases からダウンロードした版に手で入れ替えてください。

### ターミナルのペインへ飛ぶ

鳥を押すと、Ghostty・iTerm2・ターミナル（Terminal.app）・WezTerm で、そのセッションが動いているペイン（タブや分割）へ飛びます。tmux の中で動いているセッションにも飛べます。ターミナルのアプリごとに 1 回、操作の許可を macOS が聞きます。ほかのターミナル（Warp、Alacritty など）は、アプリを手前に出すだけです。VS Code・Cursor などの VS Code 系のエディタは、Tomarigi の拡張を入れると飛べます（下記）。

kitty: kitty のウィンドウへ飛ぶには、`kitty.conf` に次の 2 行を足して kitty を起動し直してください。足さない場合は、kitty を手前に出すだけです。

```
allow_remote_control socket-only
listen_on unix:/tmp/kitty
```

VS Code・Cursor などの VS Code 系のエディタ: 統合ターミナルのタブへ飛ぶには、Tomarigi の拡張を入れてください。[Tomarigi-VSCode.vsix](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-VSCode.vsix) をダウンロードし（[Releases](https://github.com/mohhh-ok/tomarigi-desktop/releases) の `tomarigi-v<バージョン>.vsix` と同じものです）、コマンドパレットの「Extensions: Install from VSIX...」で入れます（`code --install-extension <ファイル>`、`cursor --install-extension <ファイル>` でも入ります）。初めて飛ぶとき、エディタが「この拡張に URI を開かせるか」を聞くので、「Do not ask me again for this extension」に印を付けてください。拡張が無い場合は、エディタを手前に出すだけです。拡張は、ウィンドウごとにターミナルのプロセス ID を `~/.tomarigi/vscode/` に書き、Tomarigi がそれを読みます。

Sakana Code: CLI のセッションは、鳥を押すと実行中のターミナルへ飛びます。デスクトップアプリのセッションも、作業中のものは表示しますが、そのセッションへ直接飛ぶ機能はまだありません。セッション一覧には `~/.sakana/sessions.db`（`SAKANA_HOME` を変えている場合は設定でそのフォルダを追加）を使います。

ChatGPT の dot（macOS）: 簡易版の対応で、鳥の状態はあくまで目安です。ChatGPT デスクトップアプリでやり取りしている dot は、1 つにつき 1 羽の鳥として出ます。ChatGPT アプリが記録しているのは、あなたがいつ送ったかと dot がいつ書いたかだけで、Tomarigi からはメッセージの本文が読めません。そのため鳥の状態は、やり取りの順番から推し量っていて、実際と違うことがあります。あなたがメッセージを送ると、鳥は作業中になります。dot はたいてい作業の前に一度返事をするので、最初の返事が来ても作業中のままにしています。その後、あなたが送っていないのに dot からメッセージが来ると、完了にします。作業の途中で dot が送る経過報告も、最後の報告と区別できないので、完了になります。dot の最初の返事から 10 分たっても新しいメッセージが来なければ、返事待ちにします。本文が読めないので、吹き出しの要約は出ません。鳥をもっと正確にしたいときは、設定の「監視フォルダ」にある文を dot の指示に貼ってください。dot が、作業中・完了・返事待ちのどれかを `~/.tomarigi/dots/` にあるファイルに書くようになり、鳥がそれに合わせて変わります。完了と返事待ちのときは、dot が書いた一言が吹き出しに出ます。鳥を押すと ChatGPT アプリが手前に出ます。

Claude のデスクトップアプリ: デスクトップアプリの Code タブで動く Claude Code のセッションにはターミナルのペインが無いので、鳥を押すとデスクトップアプリでそのセッションを開きます。macOS で確かめています。Windows と Linux はまだ実機で確かめておらず、うまくいかない場合は今まで通りターミナルへ飛びます。

### 設定ファイル

設定画面の設定は、API キーを除いて JSON のファイル `~/.tomarigi/settings.json` にも書かれています（dev のビルドは `~/.tomarigi/dev/`、verify のビルドは `~/.tomarigi/verify/`）。手で書き換えても、コーディングエージェントに書き換えさせてもかまいません。Tomarigi が動いている間は、保存して 1 秒以内に反映し、何が変わったかを短い知らせで出します。設定画面なら受け付けない値は反映せず、その設定は前の値のままです。理由は知らせ・設定の「設定ファイル」・ログ（`[settings-file]` の行）に出ます。Tomarigi が動いていない間の編集は、次の起動で反映します。書かなかったキーは今の値のまま残り、ファイルにも書き戻します。ファイルを消してもリセットにはなりません。JSON として読めないときは何も反映せず、その間に設定画面から保存すると、壊れた中身を横の `settings.invalid.json` に残してから保存します。

ファイルの横には、`settings.schema.json`（各キーの意味。VS Code や Zed など `$schema` を読むエディタで補完とチェックが効きます）と `README.md`（AI エージェント向けの説明）を、起動のたびに書き直すので、いつも動いている版と中身が合います。エージェントに頼むときは、設定の「設定ファイル」で「エージェントへの頼み方をコピー」を押し、○○ を変えたい内容（「読み上げをこのマシンの VOICEVOX にして」）に書き換えて、エージェントに貼ってください。API キーはファイルからは読みません。設定画面に貼ってください。

前の版では、MCP サーバーを通してエージェントに設定を変えさせていました。アプリの中から AI エージェントへ指示を送れる経路をなくすため、この機能はなくなりました。登録していた場合は、`claude mcp remove --scope user tomarigi` を 1 回実行してください。

### エージェントからの報告

Claude Code と Codex は、Markdown で書いた報告（測った結果・調べた結果・比べた結果など）をあなたに送れます。報告に入れた画像・動画・音声は報告の窓でそのまま見たり再生したりでき、長い文も会話の中より窓で読むほうが楽です。届くとコンシェルジュが知らせ、報告を開いて、選んだ文にコメントを付け、コメントをまとめて 1 回そのエージェントに返します。届いた報告は 1 つの窓の左に新しい順に並びます。エージェントが「消してよい」「残す」のような答えのボタンを報告に置くことがあり、押すとその場所へのコメントになります。「このセッションを開く」で、報告を送ってきたセッションのターミナルのペインへ移り、報告の最後の「読んだと伝えて閉じる」で、読んだことをエージェントに伝えて閉じます。作業が全部終わったエージェントが「セッションを閉じてよい」と付けて送った報告では、最後に「報告とセッションを閉じる」も出て、押すとそのセッションのターミナルのペインも一緒に閉じます（macOS の Ghostty と、Claude Code を tmux で使っているとき。ほかでは、手で閉じるよう案内が出ます）。使うには、設定の「報告」で、エージェントごとに「使えるようにする」を押します。Tomarigi の報告の skill がそのエージェントの skill のフォルダ（Claude Code は `~/.claude/skills/`、Codex は `~/.agents/skills/`）に置かれ、エージェントで新しく始めた会話から使えます。ボタンを押すまでは何も置きません。「使うのをやめる」で取り除けます。その場所に別のものがすでにあるときは、そのままにします。報告が出ないときは、同じ節の「報告が出ないときに貼る行」から使っているエージェントの行をコピーして、そこに出ているファイル（Claude Code は `~/.claude/CLAUDE.md`、Codex は `~/.codex/config.toml`）の最後に貼ってください。この行は報告の skill のフォルダにある文を指すので、貼るのは一度だけで、Tomarigi を更新するとエージェントが読む中身も新しくなります。Codex は、貼った後に端末で起動したとき、貼った hook を確かめるよう一度だけ聞いてくるので、信頼（trust）してください。前の版で文そのものを貼った場合は、その節を消してください。報告を使うのをやめるときは、貼った行も消してください。

スクリプトや別のエージェントから Claude Code・Codex を道具として起動し（`codex exec`・`claude -p` など）、その答えを受け取るときは、環境変数 `TOMARIGI_NO_REPORT=1` を付けて起動してください（例: `TOMARIGI_NO_REPORT=1 codex exec "…"`）。付けると、その実行からは報告が送られず、答えは起動した側に返ります。Codex の設定（`~/.codex/config.toml` の `shell_environment_policy`）で、Codex が動かすコマンドに渡す環境変数を絞っているときは、`TOMARIGI_NO_REPORT` も渡るようにしてください。

報告の窓で使えるキー（Windows と Linux では Cmd の代わりに Ctrl）: Cmd+F で報告の中を検索します（次の一致は Enter か Cmd+G、前は Shift+Enter か Shift+Cmd+G）。Cmd+プラス・Cmd+マイナス・Cmd+0 で、報告の窓の文字を大きく・小さく・元の大きさにします。Cmd+W で表示中の報告を閉じます（何か書いてあれば先に確かめます）。Shift+Cmd+W と窓の閉じるボタンは、確かめてから窓の報告をすべて閉じます。一覧の行の閉じるボタンは、その報告を閉じます。Esc は、窓の中で開いている物（拡大表示・コメント欄・検索欄）を 1 つずつ閉じます。

Tomarigi を消す前に、設定で「使うのをやめる」を押してください。先に消してしまったときは、入れ直した Tomarigi の設定にその行が出て、「使えるようにする」で置き換えられます。

コメントに添付したファイルは、エージェントが読めるように、送ってから 7 日間 `~/.tomarigi/attachments/` にコピーを残します。同じ節の「残しているコピーをいま消す」で、すぐに消せます。

### Windows と Linux

- 鳥を押すと、ターミナルのウィンドウを手前に出します。タブや分割までは選べません（Linux でも tmux の中のセッションならそのペインへ飛びます）。Windows Terminal は、そのとき表示しているタブのまま手前に出ます。Wayland のセッションでは、Xwayland で動いているターミナルだけを手前に出せます
- Windows のインストーラーには署名が無いため、初回の起動で Windows SmartScreen の警告が出ます（「詳細情報」→「実行」）
- Linux: API キーは GNOME Keyring か KWallet に保存します。どちらも動いていないと保存できません。トレイのアイコンを押すとメニューが開きます（「表示 / 非表示」はメニューの中です）。背景はぼかしません。常に手前に出るかはウィンドウマネージャー次第です。音声合成の無い Linux では、読み上げはローカルの TTS サーバーを選んだときだけ使えます

## 開発

ビルドなど開発の手順は [README.md](README.md)（英語）にあります。

秘密情報は commit の前（`.githooks/pre-commit`）と CI（`.github/workflows/gitleaks.yml`）で gitleaks が検査します。入れ方は `brew install gitleaks` で、`bun install` が `core.hooksPath` を `.githooks` に設定します。

## ライセンス

MIT（LICENSE を参照）。キャラクター画像（`src/assets/`）は OpenAI の gpt-image で生成したもので、同じ MIT ライセンスで配布しています。
