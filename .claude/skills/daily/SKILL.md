---
name: daily
description: このリポの毎日の確認。依存と Bun の脆弱性を見て、あれば直して確かめ、main に入れるところまで進める。「daily」「デイリー」「脆弱性を見て」などと言われたとき、または `/daily` で発火する。
---

# daily

## 1. 脆弱性を見る

GitHub のアラートは `bun.lock` の中を見ないので、アラートが 0 件でも脆弱性が無いとは扱わない。次を全部見る。取れなかった物（403・通信の失敗）は当たりなしと扱わず、報告する。

- `bun audit`（アプリ）と `bun audit --cwd vscode-extension`（VS Code 拡張。lock が別）
- `gh api --paginate "repos/mohhh-ok/tomarigi-desktop/dependabot/alerts?state=open"`（Rust の `src-tauri/Cargo.lock` はここで見る）
- `gh api "/advisories?ecosystem=npm&affects=bun@$(cat .bun-version)"`（CI とリリースのビルドが使う Bun）

当たりが無ければ 2 と 3 は飛ばす。

## 2. 直す

1. 上げる前に、下の「確かめ」を流して結果を取る
2. 当たったパッケージだけを上げる。先に `bun audit fix --dry-run` で中身を見る（拡張は `--cwd vscode-extension` を付ける）。`(downgrade)` と出た物は、勧告が古い版を調べていないだけのことがあるので、勧告を読んでから決める。親の指定で止まる物は `bun why <パッケージ>` で親を見て、親を上げる。Bun は `.bun-version` を上げる
3. 親の新しい版でも直らない物は、使われ方と changelog を見て、動くと確かめられれば `package.json` の `overrides` で上げ、下の表に足す。直せなければ「直せないと確かめた物」に、勧告の URL・理由・確かめ方を足す
4. lock の差分を読む。同じパッケージの版が新しく分かれていないか、組で使う物の片方だけが上がっていないか（`react` と `react-dom`、`glob` と `minimatch`、npm の `@tauri-apps/*` と `src-tauri/Cargo.toml` の tauri）を見る
5. 「確かめ」と 1 をもう一度流す

`@types/vscode` は `engines.vscode` と一緒にしか上げない（docs/release.md）。

### `overrides` で上げている物

親が新しい版を受け入れたら `overrides` から外す。当たりのある無しに関係なく、下のコマンドで見る。

| 物 | 理由 | 外せるかの確かめ方 |
|---|---|---|
| `domutils`（`package.json`） | budoux → linkedom → htmlparser2 10 が `^3.2.2` を求め、3 系に修正版が無い（https://github.com/advisories/GHSA-42h4-gpjh-8xhf ほか）。画面のビルドの出力（`dist`）には入らない | `npm view linkedom dependencies.htmlparser2` が 12 以上になる |
| `minimatch`（`vscode-extension/package.json`） | vsce と mocha が `^10` を求め、10 系に修正版が無い（https://github.com/advisories/GHSA-g3hv-75wg-m249 、https://github.com/advisories/GHSA-c859-jr93-m5j4 ） | `npm view @vscode/vsce dependencies.minimatch` と `npm view mocha dependencies.minimatch` が両方 `^11` 以上になる |
| `glob`（`vscode-extension/package.json`） | mocha が `^13` を求める（https://github.com/advisories/GHSA-qxr8-q827-836c ）。13 系と 14 系に修正版が無い（https://github.com/advisories/GHSA-ph72-6qx5-m2gq 、https://github.com/advisories/GHSA-w4g8-mp59-hhc3 ） | `npm view mocha dependencies.glob` が `^15` 以上になる |

### 直せないと確かめた物

なし。

## 3. 確かめ

- アプリ: `bun run typecheck`・`bun run build`・`bun test tests/`。`src-tauri` を変えたときは `bun run test`（cargo のテストも流れる）
- 拡張（`vscode-extension` で）: `bun run typecheck`・`bun run test`・`bun run package`。`package` が出すファイルの一覧が、上げる前と同じことを見る（vsce が `.vscodeignore` を minimatch で読む）。`bun run test:integration` は画面に VS Code の窓を出すので、CI に任せる
- `overrides` の物を変えたとき: `linkedom` の `parseHTML` と `querySelectorAll` が Node で動くこと、`mocha '<フォルダ>/*.spec.js'` がファイルを見つけることを見る
- 画面: `bun run build` の後に `bunx vite preview --port <空きポート> --strictPort` で起動し、headless のブラウザで `/?mock=1&preset=asking&concierge=` を開く。鳥と吹き出しが出て、タブを切り替えられることを見る。コンソールの `metadata`・`transformCallback`・`invoke` を読めないという TypeError は、ブラウザに Tauri が無いために出る物で、それと favicon の 404 のほかにエラーが無いことを見る。終わったら止める

## 4. 出し方

- コミットして、`main` に push する。CI の `test` と `windows` が通るまで見る
- 使う人には、次のリリースで届く（docs/release.md「Cutting a release」）。リリースは、出す前にユーザーに聞く。配る物に入る依存が直ったときは、そのことを添えて聞く

## 5. 報告

直した物・`main` に入ったか・`overrides` と直せない物の変化だけを報告する。当たりも変化も無い日は「脆弱性なし」の 1 行にする。
