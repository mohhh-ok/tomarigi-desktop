# Download page

The GitHub Release lists about 11 files (the installers plus the updater's signatures, `latest.json`, and `.app.tar.gz`), and many people can't tell which one to take (the user: 「いまのgithubのreleaseだとどれをだうんろーどすればいいかわからないひとおおいとおもうねん。せんようぺーじあったほうがいいかな」, then 「おk」 to Claude's proposal below)

- A page of its own at `https://moh-tech.net/tomarigi/desktop/` (English at `/en/tomarigi/desktop/`), in the `moh-tech-net` repo (static files, deployed on push to main). Not a section of `/tomarigi/`, which was then the Chrome extension's page and said it makes no network requests, unlike the desktop app (Claude's own decision)
- The page detects the visitor's OS and shows one main download button for it: macOS `.dmg`, Windows `-setup.exe`, Linux `.deb` / `.AppImage`. The other OSes' files and the VS Code / Cursor extension (`.vsix`) are listed below it, smaller. The updater's files (`.sig`, `latest.json`, `.app.tar.gz`) are not shown
- Every download link is GitHub's `https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/<name>`, so a click always downloads the file directly and the page isn't edited for each release. For that, each release also carries copies under names without the version: `Tomarigi-macOS.dmg`, `Tomarigi-Windows-setup.exe`, `Tomarigi-Linux.deb`, `Tomarigi-Linux.AppImage`, `Tomarigi-VSCode.vsix`, uploaded by the release workflow (names are Claude's own decision). Before, links were built in the browser from the GitHub API, whose limit for visitors without a login is 60 requests an hour per IP; when it failed, the "Download" button opened the Releases page instead (the user: 「くりっくでちょくせつだうんろーどじゃないのはちょっとさぎやな」). A Cloudflare Worker calling the API was the other option; the copies were chosen since they need no code or token on the site (the user: 「ふぁいるめいのこぴーにしようか」)
  - The version number and file sizes shown under the button still come from the GitHub API (cached in the browser); when it fails they are just not shown
  - v0.10.0, released before this, gets the copies added by hand
- The page also carries what README's "Install" says that a first-time user needs: requirements, first launch on macOS and Windows SmartScreen, jumping to the terminal pane (permissions, kitty, VS Code extension), and updates
- And a paragraph on reports from agents, as README's "Reports from your agents" (docs/design/reports.md RB8): what they are, and that each agent is turned on with "Turn on" in settings → Reports
- README and the GitHub Release notes link to it. `/tomarigi/` and `/en/tomarigi/`, which were the Chrome extension's page, redirect to it, since the extension is being withdrawn (the user: 「tomarigiのchrome拡張をなくそうとおもうんだよ。２つあるとややこしいやろ」). The extension's privacy policy at `/tomarigi/privacy/` stays for people who still have it installed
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

Status: done — README.md and README.ja.md (the Features / 機能 line, README.ja.md's section, the gallery's fifth row), the gallery's fifth image (`docs/images/gallery-5-report-<en|ja>.webp`), and the download page in Japanese and English. Left: pushing the moh-tech.net changes once the release that carries reports is published

The release after v0.19.6 is the first to carry reports (docs/design/reports.md) in released builds. The pages that introduce the app are updated for it (the user: 「今回tomarigi-boardをついかしたから、紹介ページとかもこうしんしてほしいんだよ」)

- Pages: the download page in Japanese and English (the paragraph on reports that RB8 already asks for, which it didn't have yet; this finishes RB8's page part), README.md (one line in Features; its "Reports from your agents" section exists) and README.ja.md (one line in 機能, and the whole section, which it lacks). Not changed: the moh-tech.net top page's Tomarigi card, which introduces the birds' states rather than listing features, and `/tomarigi/` (then the Chrome extension's page) (Claude's own decisions)
- Where on the download page the paragraph and the image go, and their captions and alt text in both languages, are left to the detailed design below
- What it says, for a first-time visitor: an agent (Claude Code, Codex) sends you a report written in Markdown; the concierge tells you it has come; you read it in a window, comment on the lines, and send the comments back to that agent once; each agent is turned on with "Turn on" (ja 「使えるようにする」) in settings → Reports. Names follow the app's own words (ja 報告, en Reports) (Claude's own decision)
- A screenshot of the report window is added to the gallery as the fifth image, in Japanese and English, shot with `scripts/gallery/shoot.mjs` from the mock, and shown on the download page and in README with the other four (Claude's own decision: the page shows the app's features as screenshots)
  On the download page it is copied into moh-tech-net's `public/tomarigi/desktop/shots/` with the other eight
- The pages go live with the release that carries reports, not before: a visitor downloading before it would get v0.19.6, which has no reports. The moh-tech.net changes are pushed after that release is published (Claude's own decision). This section's heading stays as it is after the release: code and docs refer to it by its name, and renaming it gains nothing (Claude's own decision). README goes to main as soon as it is done: README.md already describes reports on main, and README follows main rather than the latest release (Claude's own decision)

### Detailed design

Claude's own decisions, checked against the section above before the work starts. The numbers of the stage are first values, changed if the shot doesn't read at the page's width.

Download page, `public/tomarigi/desktop/index.html` and `public/en/tomarigi/desktop/index.html`:
- A new `<section class="shots">` right after the Concierge section ("コンシェルジュ" / "The Concierge") and before the session list and history: the concierge is what tells you a report has come, so the two read together. Inside it the `h2`, one lead sentence (`<p>`, the body's 680px), three points (`<ul class="points">`), "how to start" as the page's numbered steps (`.steps-title` and `ol.steps`, as the install steps under the download button), then the image as one figure in `.shot-grid.shot-one` (680px, as the Concierge image: at half width the report's text can't be read), whole, not cropped (`--iw/--w/--h` the image's size, as `.whole-concierge`)
- Japanese:
  - h2 「エージェントからの報告」
  - 「Claude Code と Codex が、調べた結果を Markdown の報告にして送ってきます。会話の中より読みやすい窓で読めます。」
  - points: 「画像・動画・音声も、その場で見たり再生したりできる」「文を選んでコメントを付け、「AI に送る」でまとめてそのエージェントに返す」「届くとコンシェルジュが知らせる（API キーは要りません）」
  - 「始め方」: 1 「設定の「報告」で、使うエージェントの「使えるようにする」を押す」 2 「エージェントで新しく始めた会話で「調べた結果を報告して」のように頼む」
- English:
  - h2 "Reports from your agents"
  - "Claude Code and Codex send you what they found as a report in Markdown, to read in a window rather than in the conversation."
  - points: "Images, video and audio in it show and play right there", "Select text to comment on it; “Send to AI” sends all the comments back to that agent", "The concierge tells you when one comes (no API key needed)"
  - "Getting started": 1 "In settings → “Reports”, press “Turn on” for each agent you use" 2 "In the next conversation you start with the agent, ask for one, for example “send me a report of what you found”"
- The text was first two long paragraphs; it is one sentence, three points and two steps, since what it does and how to start were buried (the user: 「ちょっとぶんしょうがながったらしい。めりはりをつけて」). What a first-time visitor doesn't need is left to README's section: the skill's folder, "Turn off", the concierge's exact line (Claude's own decision on the form)
- The words in quotes are the app's own, checked in the locale files: the settings section 報告 / Reports and its buttons 使えるようにする / Turn on, 使うのをやめる / Turn off (`scripts/locales/reports-settings.mjs`); the concierge's line 「<name> から報告が来てます」 / "<name> sent a report" and the button AI に送る / Send to AI (`scripts/locales/reports.mjs`); the settings window 設定 / settings; the example of asking is the settings section's own (`reportsSettingsHowToAsk`)
- After a user-reviewer read the page (Claude's own decisions on its findings): the second step says what to ask the agent once it is registered (it found nothing saying how a report is asked for), and the third point that without an API key the concierge still tells you of a report (the concierge is in the section on what an API key adds, so "it works without an API key" read as unclear); the caption's 「まとめて 1 回返す」 / "back once" became 「まとめて返す」 / "back together" ("back once" read as cut off). Left as they are: "skill" and "Markdown" (the page is for people who run these agents), the phone width's small text in the image ("Open full size" is there)
- Caption and alt, the same text (as the other figures; the figcaption `aria-hidden`):
  - ja 「報告: エージェントが Markdown で書いた報告を窓で読み、選んだ文にコメントを付けて、まとめて返す」
  - en "Reports: read the report an agent wrote in Markdown, comment on the text you select, and send all the comments back together"
- The image: `/tomarigi/desktop/shots/gallery-5-report-<ja|en>.webp`, with `width` / `height` of the file, `loading="lazy"`, the link to the full size as the others

README:
- The gallery table gets a third row with the fifth image and its caption (the same text as the page's) in the left cell and an empty right cell, in both READMEs
- README.md, Features, a line after the BYOK line: "Reports: Claude Code and Codex send you reports in Markdown, images, video and audio included; comment on their lines and send the comments back together (see “Reports from your agents” below)" (shortened with the page's text)
- README.ja.md, 機能, the same place: 「報告: Claude Code と Codex が、画像・動画・音声も入る Markdown の報告を送ってきます。文にコメントを付けて、まとめて返せます（下の「エージェントからの報告」）」
- README.ja.md gets 「### エージェントからの報告」 where README.md has its section (after 設定ファイル, before Windows と Linux), the three paragraphs of README.md's section in Japanese (both sections' first paragraph also say that images, video and audio in a report are shown and played in place, and that a long text reads more easily there than in the conversation: the user asked the report skill's description to say so, and the introduction says it too, Claude's own decision), with the app's words above (設定 →「報告」、「使えるようにする」「使うのをやめる」「置き換える」 and the attachments' button (「残しているコピーをいま消す」), each checked in the locale file)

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
    The image is a PNG bar chart of the build time before and after the tag pages (4.1 s and 4.6 s, the line the second comment is on), 300×120 px, as a plotting library draws it: white ground, a title, the axis and grid lines, two colored bars with their values, so the report shows that images go in it (Claude's own decision). It is a raster file, `src/perch/mock-assets/gallery-build-time-<ja|en>.png`, made by `scripts/gallery/report-chart.mjs` (drawn on a canvas in Playwright; no outside source, so nothing to license). An SVG drawing of a browser with the tag page was there first, and read as a card in the report's own text, not as an image put in it (the user: 「画像はちゃんと画像とわかるがぞうにして」). The table has two rows: with four, the image ran past the window's bottom
    Comments: on 「記事が 1 本だけのタグ 2 種類は、一覧ページのタグの欄から外しています」 → 「外したタグのページは残っていますか？」; on 「4.1 秒から 4.6 秒に伸びました」 → 「このくらいなら気にしなくて大丈夫です」 (the shown one). Note: 「確認したらマージします」
  - en: the same in English ("# Tag pages are done", "Pages are made for 12 of the 14 tags. The 2 tags with only one post are left out of the index page's tag list.", the same two rows, "Lowercased “React” and “react”, and redirected the 3 old URLs to the new ones", "The build went from 4.1 s to 4.6 s", "Opened pull request #42", the chart titled "Build time (s)" with "Before tag pages" and "After tag pages"). Comments: "Are the pages of the left-out tags still there?", "That much is fine, don't worry about it". Note: "I'll merge it once I've checked"
- The stage: the report window is an ordinary window with a title bar (not the floating glass), so the stage gets an option to draw a macOS title bar over the frame, with the title the app gives it (`reportWindowTitle`: 「blog — タグのページを作りました」), and no glass or fade. The window alone on the first image's light wallpaper, with no terminal behind it (the user, on a shot with the terminal behind: 「うらのwindowはいらないかな」; the stage's `term: null`). Stage 788×708 CSS px (2627×2360 at the gallery's 3.33 scale), the window 740×660 at (24, 24): from 720px the side list is beside the report (`docs/design/reports.md` "The report window"), and at 740 the report's text shows at about 85 % of its size where the page shows the image 680px wide. At 520 tall (the first value) the second comment and its mark were cut off at the bottom, so the window is tall enough for the whole report and both comments above the note's block
- `docs/design/window-and-menu-bar.md` "Gallery images" gets the fifth image in its list (what it tells, the scene), and the count "four" there becomes "five"
- Copied to moh-tech-net `public/tomarigi/desktop/shots/` with the other eight

## The report window as of v0.31.0 (R21, R22, R25, R26)

Status: done (2026-12-21) — the fifth image, README.md and README.ja.md, and the download page in Japanese and English.

v0.31.0 shows every report in one window with a list of them on the left (docs/design/reports.md R21), a button to go to the sending session's terminal pane (R22), buttons the agent puts in a report (R25) and 「読んだと伝えて閉じる」 at the end of every report (R26). The fifth gallery image and the download page's paragraph on reports still show the window of before: one window a report, no list, and the line 「送ると窓が閉じ、この報告は終わります」, which the window no longer has. They are brought up to the window as released (the user, asked 「報告の窓のスクショと紹介の文を、今の画面に合わせて直しますか？」 after 「ぺーじもこうしんした？」, chose 「直す」, 2026-12-21).

Requirements:
- The fifth image (`docs/images/gallery-5-report-<en|ja>.webp`) shows the window as v0.31.0 draws it: the list on the left with more than one report in it (so a first-time visitor sees that every report comes to the one window), and the shown report with comments on its text and the note filled in, as before. What the window shows comes from the app's own mock, not drawn over
- The download page (ja and en) and both READMEs describe the window as it is now: nothing on them says one window a report, or anything the window no longer has
- The page's points say, in a visitor's words, that the reports that come are listed in one window to pick from, and that the agent can put answer buttons in a report that you press to reply. The two steps of "how to start" stay
- The page goes live now: v0.31.0, which has this window, is published (unlike the first release with reports, which the page waited for)

Basic design (the parent's decisions (Claude's)):
- The image keeps the scene of "Introducing reports" (the blog session's report 「タグのページを作りました」, its two comments and note, the light wallpaper, no terminal behind), with the list showing that report selected and two more from other sessions of the other gallery images, one of them from Codex. Whether the R25 buttons, the R22 button or the R26 button are in the shot is the detailed design's call: the shot must still read at the page's 680px, and the list and the comments come first
- The same file names and the same `scripts/gallery/shoot.mjs`, so README and the page change only their size attributes if the size changes; copied again to moh-tech-net `public/tomarigi/desktop/shots/`
- The page's new words follow the app's own (checked in the locale files), and the page, the image and README's changed lines go through `user-reviewer` before they are shown to the user
- "Introducing reports" above stays as the record of the first version; this section replaces what it says about the fifth image and the page's points

### Detailed design

Claude's own decisions, checked against the requirements and basic design above before the work starts. The stage's numbers are first values, changed if the shot doesn't read.

The fifth image:
- The window is 1000 px wide: the list is beside the report only from 960 px (`WIDE_WITH_LIST` in `report-window.tsx`); narrower, it is closed behind a bar and the shot wouldn't show it. A trial at 1000×680 cut the second comment's card and left the end of the report out, so the window is 1000×860 at (24, 24), stage 1048×908 CSS px (about 3493×3027 at the gallery's scale), the wallpaper and no terminal as before, the title bar's title as before
- The list, newest first (rows of the mock, `mockList=gallery,…`): 
  1. blog — 「タグのページを作りました」 / "Tag pages are done", Claude Code, 書きかけ / the writing mark (its two comments and note) — the row shown
  2. src-tauri — 「窓の大きさをモードごとに保存しました」 / "Window sizes are now saved per mode", Codex (the second gallery image's src-tauri session, whose ask is 「窓の大きさをモードごとに保存して」)
  3. docs — 「設定画面の説明を書き直しました」 / "Rewrote the guide to the settings screen", Claude Code (the docs session of the same image)
  The row doesn't show the agent (R21's row is name, time, title), so "one from Codex" is in the mock's data only; the shot can't show it and the page's text doesn't claim it
- The mock: the rows' names and titles come from `MOCK_ROWS` (English, a fixed table), so a gallery list gets its own rows in the browser's language: when the list's first kind is `gallery`, `mockRows` takes the names, titles and agents above (a `mockGalleryRows(ja)` in `mock-reports.ts`) instead of `MOCK_ROWS`; the second and third rows' reports are the `sample` kind (only their rows show). The report's header line then says 「blog から · <time>」 as the title bar does
- R22's 「このセッションを開く」 / "Open this session": in the shot, at the header's right, as the window has it (nothing to add)
- R25: one paragraph with two buttons in the report, after the list under 「気になったこと」: 「古い URL の転送は、1 年たったら消してよいですか？ :button[消してよい]{.go} :button[残す]{.no}」 / "May I remove the redirects of the old URLs after a year? :button[Remove them]{.go} :button[Keep them]{.no}", not pressed. Not pressed, so the comment column keeps its two comments whole; a pressed one would add a third card and push the note's block down (the list and the comments come first, basic design)
- R26's 「読んだと伝えて閉じる」 / "I've read it — tell the AI and close" and its line 「書いた内容も一緒に送ります」 at the report's end: in the shot (the window is tall enough for the report's end), as the window has it
- The second comment stays the shown one, as before

The download page (`public/tomarigi/desktop/index.html`, `public/en/tomarigi/desktop/index.html`):
- The image is shown up to 960 px wide, not the body's 680: the window is 1000 px wide now, and at 680 its text would show at about 65 % of its size. At the page's full width (the `.wrap`'s content, 1116 px, the first value) the image was about 970 px tall and didn't fit a laptop's screen whole; at 960 its text shows at about 92 % (the parent chose this). A class `.shot-wide` (`max-width: 960px`) replaces `.shot-one` on this figure; `.whole-report` gets the new image's size (3493×3027)
- Points (ja), five, the first two new:
  - 「届いた報告は 1 つの窓の左に並び、選んで読める」
  - 「エージェントが「消してよい」「残す」のような答えのボタンを報告に置くことがあり、押すとその場所へのコメントになる」 (after user-reviewer: first 「答えのボタンを置くことがあり、押すとその場所への返事になる」; the example from the image added, as "answer buttons" alone read abruptly, and 「返事」 became 「コメント」, README's word for the same thing. The same in README and en)
  - 「画像・動画・音声も、その場で見たり再生したりできる」 (as before)
  - 「文を選んでコメントを付け、「AI に送る」でまとめてそのエージェントに返す」 (as before)
  - 「届くとコンシェルジュが知らせる（API キーは要りません）」 (as before)
- Points (en): "Reports that come are listed at the left of one window, to pick and read", "The agent may put answer buttons such as “Remove them” and “Keep them” in a report; pressing one adds a comment at that place", and the three as before. Left as they are after user-reviewer: 「コンシェルジュ」 unexplained in this section (the Concierge section right above it explains it), the caption wrapping beside "Open full size" at a phone's width (as the other figures)
- The steps (始め方 / Getting started) as before
- Caption and alt (the same text): ja 「報告: 届いた報告は窓の左に並ぶ。選んだ報告の文にコメントを付けて、まとめて返す」; en "Reports: the reports that come are listed at the window's left; comment on the text of the one you pick and send the comments back together"
- The words checked in the locale files: 報告 $COUNT$ 件 / Reports ($COUNT$) (`reportListHeading`), このセッションを開く / Open this session (`reportOpenSession`, `scripts/locales/reports.mjs`), 読んだと伝えて閉じる / I've read it — tell the AI and close (`scripts/locales/report-read.mjs`); the page doesn't name the last two, the image shows them

README.md and README.ja.md:
- The gallery's fifth cell: the caption and alt above
- Features / 機能: "… comment on their lines and send the comments back together; every report comes to one window with a list (see …)" / 「… 文にコメントを付けて、まとめて返せます。届いた報告は 1 つの窓に並びます（下の「エージェントからの報告」）」
- The section's first paragraph gets, after the sentence on the concierge: "Every report comes to one window, listed at its left with the newest first; the agent may put buttons with answers in a report, and pressing one comments at that place. "Open this session" goes to the terminal pane of the session that sent it, and "I've read it — tell the AI and close" at the end tells the agent you've read it and closes it." / 「届いた報告は 1 つの窓の左に新しい順に並びます。エージェントが報告に答えのボタンを置くことがあり、押すとその場所へのコメントになります。「このセッションを開く」で送ってきたセッションのターミナルのペインへ移り、報告の最後の「読んだと伝えて閉じる」で、読んだことをエージェントに伝えて閉じます。」
- The keys paragraph: "in every report window" / 「すべての報告の窓の」 become "in the report window" / 「報告の窓の」 (there is one window)
- The `<img>` has no size attributes in README; none are added
