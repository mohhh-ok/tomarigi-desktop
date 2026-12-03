# Download page

The GitHub Release lists about 11 files (the installers plus the updater's signatures, `latest.json`, and `.app.tar.gz`), and many people can't tell which one to take (the user: 「いまのgithubのreleaseだとどれをだうんろーどすればいいかわからないひとおおいとおもうねん。せんようぺーじあったほうがいいかな」, then 「おk」 to Claude's proposal below)

- A page of its own at `https://moh-tech.net/tomarigi/desktop/` (English at `/en/tomarigi/desktop/`), in the `moh-tech-net` repo (static files, deployed on push to main). Not a section of `/tomarigi/`, which is the Chrome extension's page and says it makes no network requests, unlike the desktop app (Claude's own decision)
- The page detects the visitor's OS and shows one main download button for it: macOS `.dmg`, Windows `-setup.exe`, Linux `.deb` / `.AppImage`. The other OSes' files and the VS Code / Cursor extension (`.vsix`) are listed below it, smaller. The updater's files (`.sig`, `latest.json`, `.app.tar.gz`) are not shown
- Every download link is GitHub's `https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/<name>`, so a click always downloads the file directly and the page isn't edited for each release. For that, each release also carries copies under names without the version: `Tomarigi-macOS.dmg`, `Tomarigi-Windows-setup.exe`, `Tomarigi-Linux.deb`, `Tomarigi-Linux.AppImage`, `Tomarigi-VSCode.vsix`, uploaded by the release workflow (names are Claude's own decision). Before, links were built in the browser from the GitHub API, whose limit for visitors without a login is 60 requests an hour per IP; when it failed, the "Download" button opened the Releases page instead (the user: 「くりっくでちょくせつだうんろーどじゃないのはちょっとさぎやな」). A Cloudflare Worker calling the API was the other option; the copies were chosen since they need no code or token on the site (the user: 「ふぁいるめいのこぴーにしようか」)
  - The version number and file sizes shown under the button still come from the GitHub API (cached in the browser); when it fails they are just not shown
  - v0.10.0, released before this, gets the copies added by hand
- The page also carries what README's "Install" says that a first-time user needs: requirements, first launch on macOS and Windows SmartScreen, jumping to the terminal pane (permissions, kitty, VS Code extension), and updates
- And a paragraph on reports from agents, as README's "Reports from your agents" (docs/design/reports.md RB8): what they are, and that each agent is turned on with "Register" in settings → Reports
- README, the GitHub Release notes, and the extension's page `/tomarigi/` link to it
- The page has no link to the Chrome extension's page (the user: 「chrome拡張機能のりんくははずして。あっちはもうほとんどめんてなんすしてないしやるきもない」)
- The moh-tech.net top page (`/` and `/en/`) links Tomarigi to this page and doesn't list the Chrome extension's Tomarigi. The top page itself is specified in the moh-tech-net repo's `docs/top-page.md`
- The page shows what the app looks like: the four screenshots of README's gallery (`docs/images/gallery-1..4-*-<en|ja>.webp`, the language of the page) with their captions, so a visitor sees the app before downloading (the user: 「てかだうんろーどぺーじにすくしょいれろよ」). Where and how they are laid out is Claude's own decision
- A "Why Tomarigi?" section compares it with other tools for the same job (the user: 「できればwhy tomarigi？もほしいんだがな。他のたとえばdotsとかgrokbotとかclaude agentsとかの比較みたいなそういうかんじの」, then 「おk」 to Claude's proposal below). Claude's own decisions:
  - Compared with tools that watch or manage local agent sessions (e.g. AgentDock, Vibe Island, Claude Code's `claude agents`), and also with OpenAI's dots and xAI's Grok Bot, since many visitors know them (the user: 「Dots,grokbotは有名だからいれたいんだよなぁ」). dots and Grok Bot run their own agents in the cloud rather than watching the agent CLIs on your machine; the comparison says that plainly, as a difference in approach, so they aren't judged on points that don't apply to them (Claude's own decision)
  - Only facts checked on each tool's official page or repository go in; anything that couldn't be checked is left out, not written as "no". The table says "as of <month year>" and links each tool's source
  - claude agents: the row says, from its official page, that background sessions run under a supervisor process and keep running after the terminal is closed until they are stopped. The "who Tomarigi suits" paragraph adds, as the author's own experience and apart from the facts in the table, that background sessions that keep living on (the user: 「claude agentsはエージェントがゾンビ化するのが嫌だったんだよおれのけいけんから」) didn't suit the author; Tomarigi only reads the sessions you run in your own terminal and keeps no process alive (Claude's proposal, the user: 「おk」)
  - What the other tools do and Tomarigi doesn't (approving or replying from the overlay, usage and cost, worktrees and PRs, SSH, mobile) is stated too, and the section says who Tomarigi suits
- It is aimed at the v0.10.0 release (Claude's own decision)

## Introducing reports (the release after v0.19.6)

Status: done — README.md and README.ja.md (the Features / 機能 line, README.ja.md's section, the gallery's fifth row), the gallery's fifth image (`docs/images/gallery-5-report-<en|ja>.webp`), and the download page in Japanese and English (committed on moh-tech-net's branch `reports-pages`). Left: pushing the moh-tech.net changes once the release that carries reports is published

The release after v0.19.6 is the first to carry reports (docs/design/reports.md) in released builds. The pages that introduce the app are updated for it (the user: 「今回tomarigi-boardをついかしたから、紹介ページとかもこうしんしてほしいんだよ」; Claude read "tomarigi-board" as this feature, since no other feature or repo goes by that name, and told the user so)

- Pages: the download page in Japanese and English (the paragraph on reports that RB8 already asks for, which it didn't have yet; this finishes RB8's page part), README.md (one line in Features; its "Reports from your agents" section exists) and README.ja.md (one line in 機能, and the whole section, which it lacks). Not changed: the moh-tech.net top page's Tomarigi card, which introduces the birds' states rather than listing features, and `/tomarigi/` (the Chrome extension's page) (Claude's own decisions)
- Where on the download page the paragraph and the image go, and their captions and alt text in both languages, are left to the detailed design of the session that does it
- What it says, for a first-time visitor: an agent (Claude Code, Codex) sends you a report written in Markdown; the concierge tells you it has come; you read it in a window, comment on the lines, and send the comments back to that agent once; each agent is turned on with "Register" in settings → Reports. Names follow the app's own words (ja 報告, en Reports) (Claude's own decision)
- A screenshot of the report window is added to the gallery as the fifth image, in Japanese and English, shot with `scripts/gallery/shoot.mjs` from the mock, and shown on the download page and in README with the other four (Claude's own decision: the page shows the app's features as screenshots)
  On the download page it is copied into moh-tech-net's `public/tomarigi/desktop/shots/` with the other eight
- The pages go live with the release that carries reports, not before: a visitor downloading before it would get v0.19.6, which has no reports. The moh-tech.net changes are pushed after that release is published (Claude's own decision). This section's heading stays as it is after the release: code and docs refer to it by its name, and renaming it gains nothing (the parent session's decision). README goes to main as soon as it is done: README.md already describes reports on main, and README follows main rather than the latest release (Claude's own decision)

### Detailed design

Claude's own decisions, by the session that does it (reports-pages); the parent session checks them against the section above before the work starts. The numbers of the stage are first values, changed if the shot doesn't read at the page's width.

Download page, `public/tomarigi/desktop/index.html` and `public/en/tomarigi/desktop/index.html`:
- A new `<section class="shots">` right after the Concierge section ("コンシェルジュ" / "The Concierge") and before the session list and history: the concierge is what tells you a report has come, so the two read together. Inside it the `h2`, two paragraphs (`<p>`, the body's 680px, like `.byok`'s), then the image as one figure in `.shot-grid.shot-one` (680px, as the Concierge image: at half width the report's text can't be read), whole, not cropped (`--iw/--w/--h` the image's size, as `.whole-concierge`)
- Japanese:
  - h2 「エージェントからの報告」
  - 「Claude Code と Codex は、調べた結果や測った数字を Markdown で書いた報告にして、あなたに送れます。画像・動画・音声も入れられ、窓の中でそのまま見たり再生したりできます。長い文も、会話の中より窓で読むほうが楽です。届くとコンシェルジュが「blog から報告が来てます」のように知らせ、その行を押すと報告が窓で開きます。文を選んでコメントを付け、「AI に送る」を押すと、コメントがまとめてそのエージェントに返ります。」
  - 「使うには、設定の「報告」で、使うエージェントごとに「登録する」を押します。Tomarigi の報告の skill がそのエージェントの skill のフォルダに置かれ、エージェントの次のセッションから使えます。あとはエージェントに「調べた結果を報告して」のように頼むと、報告が届きます。「登録を外す」で元に戻せます。API キーが無くても、届いた報告はコンシェルジュが知らせます。」
- English:
  - h2 "Reports from your agents"
  - "Claude Code and Codex can send you what they found or measured as a report written in Markdown. Images, video and audio in it are shown and played right in the window, and a long text is easier to read there than in the conversation. When one comes, the concierge tells you (“blog sent a report”), and clicking that line opens the report in a window. Select text to comment on it, press “Send to AI”, and your comments go back to that agent together."
  - "To use it, open settings → “Reports” and press “Register” for each agent you use. Tomarigi puts its report skill in that agent's skill folder, and the agent can use it from its next session. Then ask the agent for one, for example “send me a report of what you found”. “Unregister” takes it out again. Even without an API key, the concierge tells you when a report comes."
- The words in quotes are the app's own, checked in the locale files: the settings section 報告 / Reports and its buttons 登録する / Register, 登録を外す / Unregister (`scripts/locales/reports-settings.mjs`); the concierge's line 「<name> から報告が来てます」 / "<name> sent a report" and the button AI に送る / Send to AI (`scripts/locales/reports.mjs`); the settings window 設定 / settings; the example of asking is the settings section's own (`reportsSettingsHowToAsk`)
- After a user-reviewer read the page (Claude's own decisions on its findings): the second paragraph says what to ask the agent once it is registered (it found nothing saying how a report is asked for), and that without an API key the concierge still tells you of a report (the concierge is in the section on what an API key adds, so "it works without an API key" read as unclear); the caption's 「まとめて 1 回返す」 / "back once" became 「まとめて返す」 / "back together" ("back once" read as cut off). Left as they are: "skill" and "Markdown" (the page is for people who run these agents), the phone width's small text in the image ("Open full size" is there)
- Caption and alt, the same text (as the other figures; the figcaption `aria-hidden`):
  - ja 「報告: エージェントが Markdown で書いた報告を窓で読み、選んだ文にコメントを付けて、まとめて返す」
  - en "Reports: read the report an agent wrote in Markdown, comment on the text you select, and send all the comments back together"
- The image: `/tomarigi/desktop/shots/gallery-5-report-<ja|en>.webp`, with `width` / `height` of the file, `loading="lazy"`, the link to the full size as the others

README:
- The gallery table gets a third row with the fifth image and its caption (the same text as the page's) in the left cell and an empty right cell, in both READMEs
- README.md, Features, a line after the BYOK line: "Reports: Claude Code and Codex can send you a report written in Markdown, with images, video and audio in it, easier to read than a long reply in the conversation; the concierge tells you it has come, and you comment on its lines and send the comments back to that agent once (see “Reports from your agents” below)"
- README.ja.md, 機能, the same place: 「報告: Claude Code と Codex が Markdown で書いた報告をあなたに送れます。画像・動画・音声も入れられ、長い文も会話の中より読みやすくなります。届くとコンシェルジュが知らせ、文にコメントを付けて、まとめて 1 回そのエージェントに返します（下の「エージェントからの報告」）」
- README.ja.md gets 「### エージェントからの報告」 where README.md has its section (after 設定ファイル, before Windows と Linux), the three paragraphs of README.md's section in Japanese (both sections' first paragraph also say that images, video and audio in a report are shown and played in place, and that a long text reads more easily there than in the conversation: the user asked the report skill's description to say so, and the introduction says it too, the parent session's decision), with the app's words above (設定 →「報告」、「登録する」「登録を外す」「置き換える」 and the attachments' button, each checked in the locale file)

The fifth image (`gallery-5-report-<en|ja>.webp`, `scripts/gallery/shoot.mjs`):
- What it tells: a report from an agent is read in a window and answered with comments on its lines. The window has two comments on the report's text (marked in the text, one of them the shown one) and the note about the whole report filled in, so "Send to AI" is enabled; it is the report window as a user has it just before sending
- The mock: a new `mockReport=gallery` (`src/perch/mock-reports.ts`, `report-app.tsx`), in the browser's language (ja or en, as the other gallery presets), from the blog session of the other images (Claude Code, `cwd` `~/Dev/blog`, title 「タグのページを作りました」 / "Tag pages are done"). Its report follows the plan in the terminal of the other images:
  - ja:
    ```
    # タグのページを作りました

    14 種類のタグのうち 12 種類にページを作りました。記事が 1 本だけのタグ 2 種類は、一覧ページのタグの欄から外しています。

    ## タグごとの記事の数

    | タグ | 記事 | ページ |
    | --- | --- | --- |
    | astro | 12 | /tags/astro |
    | react | 9 | /tags/react |

    ## 気になったこと

    - 「React」と「react」を小文字にそろえ、古い URL 3 件を新しい URL へ転送しました
    - ビルドの時間が 4.1 秒から 4.6 秒に伸びました
    - プルリクエスト #42 を作りました

    ![ビルドの時間](build-time.png)
    ```
    The image is a PNG bar chart of the build time before and after the tag pages (4.1 s and 4.6 s, the line the second comment is on), 300×120 px, as a plotting library draws it: white ground, a title, the axis and grid lines, two colored bars with their values, so the report shows that images go in it (the parent session's decision). It is a raster file, `src/perch/mock-assets/gallery-build-time-<ja|en>.png`, made by `scripts/gallery/report-chart.mjs` (drawn on a canvas in Playwright; no outside source, so nothing to license). An SVG drawing of a browser with the tag page was there first, and read as a card in the report's own text, not as an image put in it (the user: 「画像はちゃんと画像とわかるがぞうにして」). The table has two rows: with four, the image ran past the window's bottom
    Comments: on 「記事が 1 本だけのタグ 2 種類は、一覧ページのタグの欄から外しています」 → 「外したタグのページは残っていますか？」; on 「4.1 秒から 4.6 秒に伸びました」 → 「このくらいなら気にしなくて大丈夫です」 (the shown one). Note: 「確認したらマージします」
  - en: the same in English ("# Tag pages are done", "Pages are made for 12 of the 14 tags. The 2 tags with only one post are left out of the index page's tag list.", the same two rows, "Lowercased “React” and “react”, and redirected the 3 old URLs to the new ones", "The build went from 4.1 s to 4.6 s", "Opened pull request #42", the chart titled "Build time (s)" with "Before tag pages" and "After tag pages"). Comments: "Are the pages of the left-out tags still there?", "That much is fine, don't worry about it". Note: "I'll merge it once I've checked"
- The stage: the report window is an ordinary window with a title bar (not the floating glass), so the stage gets an option to draw a macOS title bar over the frame, with the title the app gives it (`reportWindowTitle`: 「blog — タグのページを作りました」), and no glass or fade. The window alone on the first image's light wallpaper, with no terminal behind it (the user, on a shot with the terminal behind: 「うらのwindowはいらないかな」; the stage's `term: null`). Stage 788×708 CSS px (2627×2360 at the gallery's 3.33 scale), the window 740×660 at (24, 24): from 720px the side list is beside the report (`docs/design/reports.md` "The report window"), and at 740 the report's text shows at about 85 % of its size where the page shows the image 680px wide. At 520 tall (the first value) the second comment and its mark were cut off at the bottom, so the window is tall enough for the whole report and both comments above the note's block
- `docs/design/window-and-menu-bar.md` "Gallery images" gets the fifth image in its list (what it tells, the scene), and the count "four" there becomes "five"
- Copied to moh-tech-net `public/tomarigi/desktop/shots/` with the other eight
