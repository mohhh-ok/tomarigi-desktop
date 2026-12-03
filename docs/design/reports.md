# Reports

An agent sends the user a report written in Markdown; the concierge says that it has come, and a click opens it in a window where the user comments on it and sends the comments back to that agent (the user: 「ろーかるdevのみでゆうこうで、report-boardみたいなきのうをつけたい。skillをsymlinkでとうろくして、コンシェルジュが「xxからほうこくがきてます」っていううの。それくりっくするとreport-boardみたいなかんじのがたちああって、こめんとしたりできるの」). A report is used once: it is sent, read, commented on and answered once, then it is gone (the user: 「いまのreportboardとはちがって、いっかいきりのつかいすてね」, said of a Markdown report window the user already uses, where the agent edits the report, the window reloads it, and comments are sent again and again; then 「つまりただのaiにたいするはんのうとしてだから、いっかいきりってことね」: the comments are the user's reaction to what the agent reported, sent once). To go on, the agent sends a new report.

Status: not built. Requirements, basic design, and the detailed design (by the session that builds it).

## Local dev only

As "Requests" (`docs/design/requests.md`), the feature is on only in a local dev run (`bun run dev`, `bun run dev:web`), not in a released build (the user). In a released build no skill is linked, nothing is read from or written to the reports folder, the concierge never says a report has come, and there is no report window. Both sides are switched off: the page by the same switch as the Requests tab (a `vite build` drops it), the Rust side by being a debug build only (Claude's own decision), each with a test on the release build's output.

## The user's first minutes

1. The user starts `bun run dev`. The skill (in this repo) is linked into the agents' skill folders, so every Claude Code and Codex session started from then on can use it
2. In a session, the user asks the agent for a report, or the agent decides to send one (a measurement, an investigation, a comparison). The agent writes it in Markdown and sends it with the skill's command, which then waits in the background for the user's comments
3. Within a few seconds the concierge's bubble says 「<session name> から報告が来てます」, in the Garden and in the Concierge tab, and it is read aloud when "Read aloud" is on
4. The user clicks that line. A report window opens with the report laid out
5. The user selects text and writes a comment on it, as many as they like, writes a note about the whole report if they want, and presses "Send to AI" (ja: AI に送る). The window closes, and the line leaves the concierge's bubble
6. The agent's waiting command prints the comments and ends. The agent answers them in the conversation. The report is gone; to say more about it, the user talks to the agent in the conversation, or the agent sends a new report

## Requirements

- R1. Only in a local dev run; a released build has none of it (above)
- R2. The skill is registered by linking (a symlink to the folder in this repo, not a copy), so the skill always matches the checkout the dev run is built from (the user: 「skillをsymlinkでとうろくして」). It is linked for Claude Code and for Codex (Claude's own decision: the user runs both; the other agents in "Agents" are left out until one is asked for). An existing skill of the same name that isn't a link into a checkout of this repo is left as it is, and the dev run says so in the app log
- R3. The agent can send a report from a Claude Code or Codex session, and the report is tied to that session: the concierge names it by the session's display name, the same name its bird has (a chick's report by the chick's name, as the chick's bird). A report from a session that has no bird (not watched) still comes, named by the folder it was sent from
- R4. The concierge says 「<name> から報告が来てます」 (en: "<name> sent a report") for every report waiting, one line each, newest first, above its advice. The Concierge tab shows every line. The Garden's bubble shows at most 3 and then 「ほか N 件」, which opens the Concierge tab (Claude's own decision: the Garden's bubbles are laid out against each other by height). The line is made by the app, not by the AI, so it shows with no provider set up too; in the Garden, the concierge is shown while a report waits even without a provider, where today it is hidden without one (Claude's own decision). It is read aloud once, when it comes, with "Read aloud" on (Claude's own decision; reading follows the readout settings as everything else read)
  - Each report line starts with an icon that says it is a report, so a report line is told apart from the advice and the state lines at a glance (the user: 「報告はそれとわかるあいこんもつけてほしい」). The same icon in the Garden and the Concierge tab, readable at rest (faded) and in every icon set; it isn't read aloud. Basic design: one icon part used by both places; the icon is a document (Material's "Description", the set the app's other icons come from), chosen by the user among a document, a letter and a clipboard shown on screenshots (「あいこんはしょるいがいいな」)
- R5. A report line looks clickable (as a link in the bubble), and clicking it opens that report's window. While the window is open the line stays, and clicking it again brings the window to the front. Clicking the concierge anywhere else jumps to the terminal pane as before. At rest (faded), the line is clickable as the rest of the concierge's bubble is ("Fade until hovered")
- R6. In the window the user reads the report laid out (headings, lists, tables, code, quotes, links; raw HTML is shown as text, never run), selects any text and comments on it, edits or deletes a comment, writes one note about the whole report, and sends them all at once. A report is sent once (the user: 「いっかいきり」); after the send the window closes and the report is gone
  - The mouse cursor fits each part it is over, in the report window and on the concierge's report lines (the user, of the report window: 「まうすかーそるちゃんとかくにんしてやそれぞれのこんぽーねんとにあたるまうすかーそる」): a pointing hand on what is pressed (buttons, links, report lines, 「ほか N 件」, a comment that opens for editing), a text cursor on the report's text and the comment and note fields, a not-allowed cursor on a disabled button ("Send to AI" with nothing written), and the plain arrow elsewhere (the side list's empty space, the notice of a withdrawn report). Checked on every part in WebKit and Chromium, by the cursor each part has, not by eye. The user then found the comment and note fields without a text cursor (「textarea,テキストカーソルが出てないからなおして」), fixed by setting the cursors in one place for every part
  - In a comment field, Enter confirms the comment and Shift+Enter starts a new line, as in common UIs; the Enter that confirms an IME conversion never confirms the comment (the user, in a note sent from a report: 「よくあるuiとおなじくenterで決定にしてコメントは imeは注意して」)
- R7. The agent gets exactly what the user sent: each comment with the text it is on as shown, where in the Markdown that text is (its first and last line in the file, and the nearest heading above), and the note. When the place can't be told (a selection across a table's cells, say), the comment still goes with its text and the heading, and no line. Or the agent gets that the user closed the report without sending
- R8. Closing the window without sending, with comments written, asks first in the window (send / discard / keep writing); without comments it closes at once. Either way, closing ends the report, and the agent is told it was closed without comments
- R9. Comments being written are never lost without the user choosing so: they are kept as they are typed, so a restart of the app (the window closed by quitting, not by the user) brings them back when the report is opened again; a window the user closes ends the report as R8 says. When the agent no longer waits (its waiting command stopped: interrupted, the session ended, or a newer report replaced it, R10), the line leaves the concierge; an open window says so, keeps what the user wrote, and offers to copy it all as text (to paste into the conversation) and to close. A send that finds the agent gone the moment it is pressed is shown the same way, never as sent
- R10. Sending the same file again from a session that has it waiting replaces it: the older report's waiting command is told it was replaced, and the concierge shows the new one. A different file from the same session is a report of its own, and both wait (Claude's own decision: subagents (chicks) share their parent's session id, so replacing by session alone would let two chicks working in parallel withdraw each other's reports)
- R11. If no dev run is up when the agent sends, the command fails at once and says so (start `bun run dev`; the agent tells the user and shows the report in the conversation instead), so the agent doesn't wait for nothing
- R12. Two dev runs at once (two worktrees) don't both handle the same report: one of them, the first started, shows the reports; the other shows none and says why in the app log (Claude's own decision)
- R13. Images in the report are shown (the user, in a note sent from the report window: 「画像はでてほしいなぁなんとかならんか？」; before, images were shown as their alt text by Claude's own decision). A local image (a path relative to the report file, or absolute) and a remote one (`https://`) are both shown
  - Basic design: images are taken when the report is sent, not when it is read: the command copies each local image, and downloads each remote one, into the report's folder, and the window shows only those copies. So the window still loads nothing from the network or from disk outside the report's folder, and what the user sees is the report as it was sent (it is used once). An image that can't be taken (missing, not an image, a download failing or over 15 seconds, over 10 MB, or past 50 MB for the whole report) is shown as its alt text with a short note why, and the send still goes. Only PNG, JPEG, GIF, WebP and SVG are taken; an SVG is shown as an image (`<img>`), never inline, so no script in it runs (Claude's own decisions)
  - Audio and video in the report are shown too, as players (the user: 「音声や動画ものせれるようにしてほしい」). Written the same way as an image (`![<alt>](<path or URL>)`); what the file is decides whether it is shown as an image, an audio player or a video player, so the agent needs nothing new to learn. Taken the same way as images: copied or downloaded into the report's folder when the report is sent, and the window plays only those copies. A player shows its controls, doesn't play until the user presses play, and never plays by itself when the window opens. Formats: those both WebKit (the macOS app) and Chromium play (the list is the detailed design's). Limits for audio and video: 200 MB a file and 500 MB for the whole report with images, a download up to 120 seconds; past them, the alt text with the reason, as for an image (Claude's own decisions: a minute of screen recording is tens of MB, so the image limits would refuse most videos)
  - A link opens in the default browser only when clicked (Claude's own decision: a report is written by an agent, which can carry text from outside)
- Checks: with the dev run, from a Claude Code session and from a Codex session, send a report, see the line in the Garden and the Concierge tab (and faded), open it, comment on a heading, a table cell, a selection across cells and a list item, send, and see the agent get them with the right lines; close a report with and without comments; write comments, restart the dev run, and find them back; interrupt the waiting command with the window open and copy the comments; send twice from one session; send with the dev run stopped; start two dev runs; send 5 reports and see the Garden's 3 lines and 「ほか 2 件」; a report with an image and a remote link; and the release build's output (page and Rust) has none of it (tests, as for the Requests tab)

## Basic design

- The skill: a folder in this repo with its `SKILL.md` and its command. The dev run links it as `~/.claude/skills/<skill name>` (Claude Code) and `~/.agents/skills/<skill name>` (Codex). Linking is done by the dev run (the dev script or the debug build), never by a released build. The skill's name is the detailed design's; it starts with `tomarigi-`. Checked by the implementing session (codex-cli 0.164.0): Codex reads skills from `~/.agents/skills`, symlinks included; a Codex agent is not woken when a command it ran in the background ends, while Claude Code is (a background Bash's end notifies the session, main session and subagents alike)
- How the agent waits: Claude Code runs the command in the background, so the session stays free while the user reads. Codex runs it in the foreground and waits, so the comments reach it by themselves as in Claude Code (the user chose this, 「1で」, over Codex returning at once and taking the comments only when the user tells it to). What this costs, written in `SKILL.md` and known to the user: while the user reads, that Codex session is in the middle of its turn; talking to it means stopping it (Esc), which withdraws the report (R9). Codex calls the model about once a minute while it waits (mostly cached input; about 20 calls for 20 minutes)
- Codex's sandbox (`workspace-write`) can't write the reports folder or run `ps`, so a send from inside it fails. `SKILL.md` tells Codex to run the command outside the sandbox (asking for escalated permissions), so depending on the user's approval settings Codex may ask to run it on each send; the command judges the dev run by `handler.json`'s age alone when `ps` can't run. The folder stays where it is: moving it under `/tmp` so the sandbox could write it was not taken, as it would put the user's reports where other users can see them more easily (the parent session's decision, on the implementing session's proposal)
- The skill tells the agent: write the report as a Markdown file with the conclusion right under the `#` title and `##` sections; send it with the command run in the background; when it ends, read the comments with the Markdown file and answer each in the conversation; if it was closed, replaced or no dev run is up, say so to the user
- The session id comes from the agent's environment (Claude Code's `CLAUDE_CODE_SESSION_ID`, Codex's `CODEX_THREAD_ID`). That it is the id the app knows the session's bird by is to be checked in the detailed design for both agents
- Between the agent and the app: files only, no server and no port. The folder is the dev data folder's `reports/` (`~/.tomarigi/dev/reports/`, beside the dev settings file; "Settings file"), made with 0700 and its files 0600, since reports hold the user's work
  - Sending copies the Markdown into a folder of its own with the session id, the agent, the folder it was sent from, the title (the first `#` heading), the time, and the waiting command's process id and start time (so a reused process id isn't taken for it). The copy is what the window shows; editing the original after sending changes nothing. A report over 1 MB is refused by the command (Claude's own decision)
  - The app watches the folder, shows each report, and checks the waiting process every few seconds: when it is gone, the report is withdrawn (R9)
  - Comments being written are saved in the report's folder as they change (R9)
  - Sending from the window writes the result (the comments and note, or closed, or replaced) into the report's folder; the waiting command prints it as one JSON on stdout and ends, and the folder is deleted. The JSON's shape is fixed in the detailed design and written in `SKILL.md`
  - A dev run handling reports keeps a file in the folder fresh every 2 seconds with its process id; the command takes the dev run as up when it is under 10 seconds old and its process is alive (R11), and a second dev run seeing a live one leaves the reports to it (R12) (the numbers are Claude's own decisions)
- How much is kept: one folder per report waiting (the Markdown copy and a few small JSON files). It is deleted when the result is taken, and a folder whose waiting process is gone is deleted when the user closes its window or, with no window open, when found and at the dev run's launch, so nothing is left over weeks of use
- The concierge's report lines never go through the AI and aren't sent to it. They don't change when the AI is asked, and don't fire the plugins' hook ("Plugins")
- The report window is a window of its own (not inside the floating window, which is small and fades), opened by the app, titled with the session's name and the report's title. One window per report. Its UI text is translated in every locale like the rest of the app

## Detailed design

Claude's own decisions, by the session that implements it; may be changed.

### Checked before designing

Checked by running the agents (Claude Code 2.1.335, codex-cli 0.164.0):
- Codex reads a skill linked as `~/.agents/skills/<name>` (a symlink to a folder elsewhere): `codex exec` opened the linked `SKILL.md` and used it. Its docs list `$HOME/.agents/skills` as the user's skill folder and say symlinked folders are followed
- Codex isn't woken when a command it ran in the background ends: in the TUI, with `sleep 40` left as a background terminal and the turn ended, nothing more came after the command ended. Run in the foreground, it waits to the end, calling `wait` with `yield_time_ms` 60000 about once a minute. Hence "How the agent waits" above
- Claude Code, the session and a subagent alike, is woken when a background Bash ends
- `CLAUDE_CODE_SESSION_ID` is the transcript's file name (`<projects>/<dir>/<id>.jsonl`), the id the app reads a bird's session by (`sessionIdOfViewId`). After `/clear` it is the new session's id (the new transcript's name); after `--resume` it is the resumed id. `CODEX_THREAD_ID` is the thread id at the end of the rollout's name (`codexThreadIdOf`)
- A subagent (a chick) has the parent's `CLAUDE_CODE_SESSION_ID` and no variable of its own. Its Bash call is in its own transcript (`<id>/subagents/agent-<agent id>.jsonl`) once a background Bash has returned (checked by the subagent's next call), not while a foreground one runs. So a chick is told apart after the send, from that file (below)

### Pieces

- `skills/tomarigi-report/`: `SKILL.md` and `send.ts`, the command, run with `bun` (a dev run needs bun, so it is there). Nothing in the app imports it
- Rust: `src-tauri/src/reports.rs`, declared `#[cfg(debug_assertions)] mod reports;`, and its commands registered under the same `cfg`. It owns the folder: the handler file, watching, the waiting processes, writing drafts and results, the windows, linking the skill. The window label `report-<id>` gets its capability (`core:default`, `opener:default`, `core:window:allow-close`, `core:window:allow-set-title`) at run time with `add_capability`, so `capabilities/` is unchanged
- Page: `src/lib/reports-enabled.ts` with `REPORTS_ENABLED = import.meta.env.DEV === true`, the same mechanism as `REQUESTS_ENABLED`, a constant of its own so each feature's release test names its own. `src/lib/reports.ts` (the pure parts: the lines, owners, locations, the result), `src/perch/use-reports.ts` (the list from Rust, readout), `src/perch/report-lines.tsx` (the concierge's lines), `src/perch/report-app.tsx` (the window, `?view=report&id=<id>`), `markdown-it` (new dependency) for laying the report out. Every use is behind `REPORTS_ENABLED`, so `vite build` drops them and the library

### The folder

`~/.tomarigi/dev/reports/` (`dir_for` of the dev identifier + `reports`), 0700; every file 0600, written to a `.tmp` beside it and renamed.
- `handler.json`: `{ pid, startedAt, checkout, at }`, rewritten every 2 s by the dev run handling reports
- `<report id>/`, the id `YYYYMMDD-HHMMSS-<8 hex>` (sorts by time, never reused):
  - `report.md`: the copy
  - `meta.json`: `{ v: 1, id, agent: "claude" | "codex", sessionId, cwd, source, realSource, title, sentAt, waiter: { pid, startedAt } }`. `source` is the path argument as the agent typed it (used to find a chick); `realSource` is its real path (`realpath`), to tell the same file sent again (R10). Written last: a folder without it isn't shown yet
  - `images.json` and `images/<n>.<ext>`: the report's images as taken by the command ("Images (R13)"), written before `meta.json`
  - `draft.json`: `{ comments, note, savedAt }`, written by the app 300 ms after the last change
  - `result.json`: written once, by the app (sent, closed) or by a newer command (replaced)

### The command

`bun <skill folder>/send.ts <report.md>`:
1. The agent and session: `CLAUDE_CODE_SESSION_ID` → claude, `CODEX_THREAD_ID` → codex, neither → fail (`no-session`). With both (one agent started from the other's shell keeps its variable: Codex started inside a Claude Code session has `CLAUDE_CODE_SESSION_ID`, found in the Checks), the nearer of the two in the command's process ancestors; Codex when `ps` can't be run (`agentOf`)
2. The dev run: `handler.json` under 10 s old and, where `ps` can be run, its pid alive with the same start time; in Codex's sandbox, where `ps` can't be run, its freshness alone. Else fail at once (`no-dev-run`, with "tell the user so, and show the report in the conversation instead") (R11). A waiter that couldn't read its own start time writes none, and the app then checks its pid alone
3. The file: missing → `not-found`; over 1 MB → `too-large`. The title is the first `# ` line, or the file name
4. Replaces: only folders with the same agent, the same session and the same `realSource` get `result.json` `{ status: "replaced" }`; another file from the same session (another chick, say) is left waiting (R10)
5. Copies the report and writes `meta.json` with its own pid and start time (`ps -o lstart= -p <pid>`; the app reads it the same way)
6. Prints `Waiting for the user's comments on "<title>"…` to stderr, then checks every 500 ms for `result.json`; when it's there, prints it as one line of JSON on stdout, deletes the folder, and exits 0. It doesn't stop when the dev run goes away: the report shows again when a dev run comes back (R9)
7. Failures print one JSON line too, `{ "status": "error", "reason": "<above>", "message": "…" }`, and exit 1

The JSON a waiting command prints (written in `SKILL.md`):
```json
{ "status": "sent", "title": "…", "file": "<the path given>",
  "comments": [{ "quote": "the text it is on, as shown", "comment": "…", "heading": "## Results", "startLine": 12, "endLine": 14 }],
  "note": "about the whole report, or empty" }
```
`status` is `sent`, `closed` (no `comments` or `note`) or `replaced`. `startLine` / `endLine` are 1-based lines of the report as sent, and both are left out when the place can't be told (R7). `heading` is the nearest heading above, with its `#`s, or left out above the first.

### `SKILL.md`

Name `tomarigi-report`; description for agents: send the user a report written in Markdown that they read and comment on once in tomarigi (local dev run only). It says: write the conclusion right under the `#` title, then `##` sections; Claude Code runs the command with `run_in_background` and goes on, and reads the comments when it is told the command ended; Codex runs it outside the sandbox (asking for escalated permissions: the sandbox can't write under `~/.tomarigi/` or run `ps`, found in the Checks; depending on the approval settings Codex asks the user's permission each time it sends), in the foreground, and keeps waiting until it prints (while the user reads, that Codex session is in the middle of its turn; stopping it with Esc withdraws the report; it calls the model about once a minute while it waits); answer each comment in the conversation, quoting what it is on; on `closed`, `replaced` or an error, say so to the user in a line and don't send the same report again unasked; to go on, send a new report.

### Linking the skill

The page, once the watched folders are loaded, calls `reports_link_skill` with the Claude Code roots it watches (`~/.claude`, `~/.claude2`, …; each root's `skills/`); Codex is always `~/.agents/skills`. Only the dev run handling reports links (so two dev runs don't take turns). The target is `<checkout>/skills/tomarigi-report`, the checkout being `CARGO_MANIFEST_DIR/..` of the dev build. For each `<dir>/tomarigi-report`:
- missing → link it (making `<dir>` if missing)
- a link into a checkout of this repo (the target's `../../src-tauri/tauri.conf.json` names `net.mohtech.tomarigi-desktop`), or a link to nothing → link it again to this checkout
- anything else (a folder, a file, a link elsewhere) → left, and `[reports] left <path>: not a link into this app's repo` in the app log

### The dev run handling reports

At launch and every 2 s: if `handler.json` is under 10 s old with a live pid (same start time) other than this one, this run doesn't handle reports and logs once `[reports] another dev run (pid <n>, <checkout>) shows the reports`; otherwise it writes `handler.json` and handles them. So the second dev run takes over within 10 s when the first quits.

The handler, every 1 s: lists the folders, reads new `meta.json`s, and every 3 s checks each waiter (`ps -o lstart= -p`). It emits `reports-changed` with the list (`id, agent, sessionId, cwd, source, title, sentAt, withdrawn`). A report whose waiter is gone is withdrawn: with its window open it stays (the window says so); otherwise its folder is deleted. At launch, folders whose waiter is gone are deleted.

### The concierge's lines

- Owner (`reportOwner` in `reports.ts`): the bird on screen whose session id (`sessionIdOfViewId`, or `codexThreadIdOf` for Codex) and agent match. For Claude Code, the page also looks for the chick once: the newest `subagents/agent-*.jsonl` of that session written since `sentAt` whose Bash call has `tomarigi-report` and `source` in its command. Found → the chick's name (as the chick's bird); not yet found → the parent's name, looked again each second for 30 s. No bird → the last part of `cwd`
- Lines: one per report, newest first, `reportCame` 「<name> から報告が来てます」 / "<name> sent a report", above the advice. `reportLines(reports, max)` gives the lines and the rest: Garden `max` 3 then 「ほか N 件」 (`conciergeSummaryMore`, the same words the state lines use; a link that opens the Concierge tab); the Concierge tab all
- The Garden shows the concierge while a report waits even without a provider (`concierge.shown || reports.length > 0`), the lines in its bubble (`bubbleContent`) above the advice line. The Concierge tab shows them above the status report, or above the setup note without a provider
- Each line is a link (role link, underlined, `fade-target`, so it takes clicks at rest as "Fade until hovered" says); `stopPropagation` keeps the click from jumping to a pane. Click → `reports_open(id)`: makes the window or brings it to the front
- Readout: a report first seen by this run with `sentAt` under 60 s ago is read once through the concierge's readout queue when "Read aloud" is on (so a restart doesn't read old ones again)
- Nothing of this goes into the concierge's prompt or the plugins' hook

### The report window

`report-<id>`, 760×680, at least 420×360, titled 「<name> — <title>」 (`reportWindowTitle`).
- Laid out with `markdown-it` (`html: false`, so HTML shows as text; `linkify: false`). Images are the copies taken when the report was sent ("Images" below); links keep their look and `href`, every click is cancelled and opens the URL with the opener only on a click on the link. Nothing is fetched from the network or read outside the report's folder (R13)
- Each block's `token.map` is put on its element as `data-lines="start end"` (table rows on `tr`), so a selection maps to the source: `locate(selection)` takes the blocks of its start and its end; across cells of one table → no lines; otherwise from the first block's first line to the last's last, narrowed to the lines that hold the quote when the quote is found in them (`narrowToQuote`, pure, tested on a table of cases: a heading, a cell, cells across, a list item, a paragraph over lines, code). The heading is the last heading element before the start
- Selecting text shows a small "Comment" button by it; it opens a box under the quote in the side list; comments are listed in report order, each with its quote, editable and deletable. The note about the whole report is one field under the list. The side list is to the right from 720 px wide, below the report under that
- "Send to AI" is the one primary button, at the bottom of the side list, enabled when there is a comment or a note. Send → `reports_send(id, result)`: Rust checks the waiter first; gone → the window turns to the withdrawn state, never "sent" (R9); alive → writes `result.json` and closes the window
- Closing by the user (the window's close button, ⌘W): Rust holds `CloseRequested` and asks the page. With nothing written it writes `closed` and closes; otherwise a dialog in the window: "Send" / "Discard" / "Keep writing" (R8)
- Quitting the app (the menu bar's Quit, the dev run stopped or restarted) closes the windows without asking and writes nothing: the report keeps waiting, its line comes back with the next dev run, and opening it brings the draft back (R9). Rust tells the two apart by marking the quit (`RunEvent::ExitRequested`) before the windows close, and asks the page only when not quitting
- Drafts: every change saves `draft.json` (300 ms); opening the window loads it, so a restart or reopening brings them back (R9)
- Withdrawn (the waiter is gone, or `replaced`): a notice at the top 「AI はもうこの報告を待っていません」, the comments and note kept as written but not editable, "Copy all" (the quotes, comments and note as Markdown, to paste into the conversation) as the primary button, and "Close". Closing deletes the folder
- Every string of the lines (`reportCame`; 「ほか N 件」 is the existing `conciergeSummaryMore`) and of the window (its buttons, the comment box, the note, the close dialog, the withdrawn notice, "Copy all", the image's `[image: …]` and why it wasn't included) is translated in every locale, in `scripts/locales/reports.mjs`, checked by `verify:locales`

### Images (R13)

Taken by the command when it sends, shown by the window only from the report's folder.

Finding them. One module, `src/lib/report-images.ts` (pure, no i18n, no DOM), is used by the command and by the window, so both see the same images in the same Markdown:
- `reportMarkdown()` makes the markdown-it instance both use (`html: false`, `linkify: false`, the same `validateLink` as markdown-it's default except that `file:` is let through, so `![a](file:///…)` is an image and not text; the window never loads a `src` anyway)
- `imageSources(markdown)`: each image token's `src` as markdown-it gives it (after `normalizeLink`, references `![a][ref]` resolved), once each, in report order
- `classifySource(src, reportDir)` → one of: `local` (a path; relative to the folder of the report file as given, absolute, `~/…` expanded, `file://` turned into its path; percent-escapes decoded), `remote` (`https://` and `http://`; http too, since the window never loads it and a dev server's image is often on `http://localhost`), `data` (`data:image/…;base64,`, which markdown-it already lets through), `unsupported` (any other scheme)
- `sniffImage(bytes)` → `png | jpeg | gif | webp | svg | undefined`, from the bytes alone (PNG, JPEG, GIF, `RIFF…WEBP` signatures; SVG: UTF-8 text whose first element, after an optional BOM, XML declaration, comments and doctype, is `<svg`). The extension and a server's `Content-Type` are not trusted

Taking them (`take-images.ts` beside `send.ts`, called by it after the file checks and before the folder is made, so nothing waits half-written):
- The limits: 10 MB an image, 50 MB for the report, 15 s a download (connect to the last byte, `AbortSignal.timeout`). A local file is checked by `stat` before it is read; a download stops as soon as it passes 10 MB (the `Content-Length` when given, the bytes counted otherwise)
- At most 4 downloads at a time, and the results are kept in report order: image i is kept only if the total of the images kept before it plus its own size is within 50 MB, so which image is dropped for the total doesn't depend on which download ends first. A redirect is followed (up to fetch's default)
- Any address is fetched, loopback and private ones included, with no check of the host: the command runs as the agent on the user's machine, the agent can fetch the same URL itself, and what is fetched goes only to the user's own window; an image on a local dev server (`http://localhost`) is meant to be taken (Claude's own decision, on an automated review's SSRF note; the parent session agreed)
- Kept images are written to `<report id>/images/<n>.<ext>` (n from 1 in report order, ext from the sniffed type), 0600, and `images.json` beside `report.md`: `{ v: 1, images: [{ src, file, type, bytes } | { src, failed }] }`, `type` the MIME type, `failed` one of `missing` (no such file, or not a file), `not-image` (not one of the five kinds by its bytes), `too-large` (over 10 MB), `total` (past 50 MB for the report), `download-failed` (a network error or a status other than 2xx), `timeout` (over 15 s), `unsupported` (another scheme). Then `report.md`, then `meta.json` last as before
- While taking, it prints `Taking <n> images…` to stderr when there are any remote ones; the send goes on whatever fails. The JSON the command prints when it ends is unchanged (the agent wasn't told before what the user saw; images that failed are seen by the user, and SKILL.md says nothing new)
- `send.ts` imports `markdown-it` and `report-images.ts` from the checkout (`../../src/lib/report-images.ts`, `node_modules` of the checkout). The skill is a link into the checkout and bun resolves a linked script from its real path, so a dev run's checkout has them; checked from the link in the implementation

Showing them:
- `reports_get` also returns `images` (the `images` of `images.json`, or none)
- `reports_image(id, file)` (Rust, debug only, registered with the other report commands): `id` must be a report this run knows and `file` must match `^[0-9]+\.(png|jpg|gif|webp|svg)$` (no separators, so nothing outside `<id>/images/` can be named); the file must be a plain file (not a link, by `symlink_metadata`) of at most 10 MB. Returns the bytes as a raw IPC response (`tauri::ipc::Response`), else an error. This is how the window reads only the report's folder: there is no asset protocol (it would need the `protocol-asset` feature and a static scope in `tauri.conf.json`, in the release build too) and no custom scheme; the report window's run-time capability is unchanged, as the app's own commands need none
- The page, on load, gets every kept image's bytes, makes a `Blob` with the MIME type from `images.json` and an object URL, and renders after they are in (an image whose copy can't be read shows as failed with the reason `unreadable`, below). The URLs are revoked when the window unloads
- `renderReport(markdown, images)`: an image whose `src` is kept → `<img class="report-image" src="blob:…" alt="<alt>" title="<title>" data-lines …>`; failed → `<span class="report-image-alt">[image: <alt>]</span><span class="report-image-note">(<why>)</span>`; no `images.json` at all (sent by an older command) → the alt text alone, as before. An SVG is only ever an `<img>`, where WebKit and Chromium run no script and load nothing it points to
- As a second guard, the report view sets a `Content-Security-Policy` `<meta>` with `img-src blob:` before it renders (in `boot.tsx`, only for `view=report`; `csp` in `tauri.conf.json` stays `null` for the other windows), so even a bug that put another `src` on an `<img>` loads nothing. A meta added by script is enforced in WebKit and Chromium alike (a blob loads; a data URL and the page's own origin are blocked): `tools/report-csp-check.mjs`
- Look: `max-width: 100%`, `height: auto`, a 1 px border in the window's border color on a slightly lighter ground (so a transparent PNG or a dark SVG stays visible). Alone in its paragraph (a link around it aside) it is a block (`report-image-block`, decided by the layout from the paragraph's tokens, since CSS `:only-child` doesn't count the text around it); with text around, it stays in the line. The cursor: the plain arrow on an image (it isn't text to select or a thing to press), the hand on an image inside a link; added to the cursor rules at the top of `report.css`, and to the table of `tools/report-cursor-check.mjs` (`.report-image` default, a linked one pointer, `.report-image-note` text as the rest of the report's text)
- Why it failed, after the alt text, in the report's text color dimmed and smaller, in parentheses, with no underline, border or background, so it reads as a remark and not as something to press (`reportImageWhy_<reason>`): ja 「画像を取り込めませんでした: ファイルが見つかりません」, 「… 画像ではないファイルです」, 「… 10 MB を超えています」, 「… 報告の画像が合計 50 MB を超えました」, 「… ダウンロードに失敗しました」, 「… ダウンロードが 15 秒を超えました」, 「… この種類の場所からは取り込めません」, 「… 読み込めませんでした」 (`unreadable`, the window couldn't read the copy); en "Image not included: file not found" and so on. In every locale (`scripts/locales/reports.mjs`)
- Comments: an image has no text, so a selection over it quotes the text around it, as before; a failed image's alt text and note can be selected and commented on as text

How much is kept: a waiting report's folder holds up to 50 MB of images beside its Markdown, deleted with the folder when the result is taken, as before ("Basic design", "How much is kept": one folder per report waiting). Several reports waiting at once can hold 50 MB each.

Mock: `?mock=1&view=report&mockReport=images` shows a sample with one kept image (a small PNG and an SVG made in the page), and one of each failure, for the screenshots and the cursor table.

### Audio and video (R13)

Written as an image (`![<alt>](<path or URL>)`), found, taken and failed the same way as images; what the bytes are decides image, audio or video. What differs from images, and what changes for images with it:

Kinds taken, by their bytes (`sniffMedia`, beside `sniffImage`; neither extension nor `Content-Type` trusted):

| Kind | Bytes | Shown as | MIME |
|---|---|---|---|
| MP4 | `ftyp` at 4, brand other than below | video | `video/mp4` |
| QuickTime (`.mov`, macOS screen recordings) | `ftyp` at 4, brand `qt  ` | video | `video/quicktime` |
| M4A | `ftyp` at 4, brand `M4A ` / `M4B ` | audio | `audio/mp4` |
| WebM | EBML `1A 45 DF A3`, doctype `webm` | video | `video/webm` |
| MP3 | `ID3`, or an MPEG audio frame sync | audio | `audio/mpeg` |
| WAV | `RIFF…WAVE` | audio | `audio/wav` |
| FLAC | `fLaC` | audio | `audio/flac` |
| AAC (ADTS) | `FF F1` / `FF F9` | audio | `audio/aac` |
| Ogg (Vorbis, Opus) | `OggS` | audio | `audio/ogg` |
| WebM with audio only | as WebM, its TrackType elements (`83 81 xx`) all audio | audio | `audio/webm` |

- The list is the candidates both engines are known to play in their usual builds (WebKit on macOS through AVFoundation: MP4/MOV with H.264 or HEVC, AAC, MP3, WAV, FLAC, WebM with VP8/VP9 and Opus; Chromium: the same except QuickTime and HEVC depend on the build). It is checked, not assumed, before it is settled: a sample of each (made with ffmpeg: H.264/AAC MP4, H.264 MOV, VP9/Opus WebM, Opus WebM audio, Vorbis and Opus Ogg, MP3, AAC M4A, ADTS AAC, WAV, FLAC) is played in the dev run's window (WKWebView) and in Google Chrome, and only a kind that doesn't play in the dev run is taken off the list (the parent session: nothing is left out beforehand). The results are the table "Played" below. Not candidates: Matroska (`.mkv`), AVI (neither engine plays them)
- A container doesn't say its codec, so a file of a listed kind can still fail to play (a ProRes `.mov` in Chromium, say). The window listens for the player's `error` and shows the alt text with the reason `unplayable` instead (「この形式はここでは再生できません」); the agent doesn't learn of it, as with images
- An MP4 with only audio and an `isom` brand is shown as a video player (a black strip with the audio's controls). Telling it apart needs the `moov` box, which can be at the file's end; not done (Claude's own decision)

Limits (requirement): an image 10 MB, an audio or video file 200 MB, images 50 MB for the report as before, and everything 500 MB for the report. A download is cut at 120 s while its kind isn't known; once the first bytes say it is an image, its limits become the image ones (15 s from the start, 10 MB). New reasons: `too-large` says which limit by the kind (「10 MB を超えています」 for an image, 「200 MB を超えています」 for audio and video, two keys), `total` likewise (50 MB of images, 500 MB in all), `timeout` likewise (15 s, 120 s); `not-image` becomes 「画像・音声・動画として出せないファイルです」, and `unplayable` is new. All in every locale

Taking, what changes for all kinds:
- Written to the report's folder as they come, not held in memory: 4 downloads of up to 200 MB each can't be held at once. A local file is copied (`copyFileSync`), a download streamed to `<id>/media/<n>.part` and renamed when it ends; dropped ones are deleted. So the folder exists before `meta.json`; a folder without `meta.json` is already ignored by the dev run, and the command deletes it on any failure of its own. A folder left without `meta.json` (the command killed while taking) is deleted by the dev run when it is over an hour old (at launch and on each scan)
- The folder is `<id>/media/` for every kind (images included; `images.json` becomes `media.json` with `kind: "image" | "audio" | "video"` on each entry). `reports_get` reads `images.json` too, for a report sent by the command before this change
- The message `Taking <n> images…` becomes `Downloading <n> file(s)…`
- The alt text of anything not shown is `[<alt>]` (it was `[image: <alt>]`; it may be audio or video now), and the reason's lead-in is 「取り込めませんでした」 / "Not included" for every kind. An image whose copy doesn't load in the window gets `unreadable`, a player that can't play `unplayable`, both by the element's `error` caught on the report
- `SKILL.md` says images, audio and video are written as an image and taken when sent, with the kinds and limits, so the agent writes the alt text to say what the file showed

Showing (the window), what changes for all kinds:
- A file of 200 MB can't go through IPC as one message, and a player seeks by reading ranges. So the window reads the copies through a URI scheme of its own, `tomarigi-report` (`tomarigi-report://localhost/<id>/<file>` on macOS and Linux, `http://tomarigi-report.localhost/<id>/<file>` on Windows; `convertFileSrc` from `@tauri-apps/api/core` gives the right one), registered with `register_asynchronous_uri_scheme_protocol` on the builder under `#[cfg(debug_assertions)]` only, so the release build has no scheme. It serves only a report the dev run handling reports knows (in the verify build, where nothing is handled, every request is a 404), and only a file whose name matches `^[0-9]+\.(png|jpg|gif|webp|svg|mp4|mov|webm|m4a|mp3|wav|flac)$` in that report's `media/`, a plain file (not a link). With a `Range` header it answers `206` with `Content-Range`, at most 4 MiB a response for an open range (`bytes=n-`); without one, `200` with the whole file up to 10 MB and otherwise `206` with the first 4 MiB and `Accept-Ranges: bytes`; `HEAD` gets the headers and the length only; the `Content-Type` is the MIME from the file's extension. The file is read with a seek, so a 200 MB video is never in memory. Tauri 2.12's own asset protocol (`tauri/src/protocol/asset.rs`) answers ranges the same way, at most 1000 KiB a response, which is how it plays video on macOS; but it sends a whole file when no range is asked, which this scheme doesn't do past 10 MB. Whether WebKit's and Chromium's players accept a `206` to a request without a range is checked in the implementation (they ask with a range for media in practice); if not, such a request gets `200` with the whole file only up to 10 MB and `416` past it. Checked by playing every kind and seeking in a 200 MB video in the dev run
- Images move to the same scheme, and `reports_image` and the blob URLs are dropped: one way of reading the folder for every kind, and an image no longer waits for all the others before the report shows (Claude's own decision, proposed here)
- The CSP meta becomes `img-src tomarigi-report: http://tomarigi-report.localhost blob:; media-src tomarigi-report: http://tomarigi-report.localhost blob:` (`blob:` stays for the browser mock, whose copies are made in the page). `tools/report-csp-check.mjs` checks media too
- Players: `<video controls preload="metadata" playsinline>` / `<audio controls preload="metadata">`, with the alt text as `aria-label` and `title`; no `autoplay`, and nothing in the page calls `play()`, so nothing sounds until the user presses play. `preload="metadata"` reads only the start (its length and first frame), not the whole file. A video is at most the report's width and 60 % of the window's height; an audio player is the report's width up to 480 px. Each is a block of its own, as an image alone in its paragraph
- Cursor: the plain arrow on a player (`.report-markdown :is(video, audio)`, in the rules at the top of `report.css`); the controls inside are drawn by the engine, which gives them their own cursor. Rows added to `tools/report-cursor-check.mjs`

How much is kept: a waiting report's folder can now hold up to 500 MB, deleted with the folder when the result is taken; several reports waiting can hold 500 MB each. That is disk only: the window reads at most 4 MiB a response.

Mock: `mockReport=media` adds an audio and a video player (short files made in the page with `MediaRecorder` where the engine has it, otherwise the players' failed state) and the new failures.

Tests: `sniffMedia` on each kind and near misses (a `ftyp` of each brand, Matroska, Ogg, a RIFF AVI); taking with the limits by kind (a sparse 201 MB file, the image limits applied once the first bytes say image, 500 MB in all, a download over the limit streamed and cut); the scheme's request handling as a pure function in Rust (`range_of(header, len)` and the file-name check: open range, closed range, past the end, no range, a bad name); in the dev run, every kind of the table played and a 200 MB video sought to its middle.

### dev:web and the mock

`bun run dev:web` is the browser mock (no Rust): `?mock=1&reports=<n>` seeds n reports from named sessions for the Garden and the Concierge tab; `?mock=1&view=report&mockReport=<sample|draft|withdrawn>` shows the window with a sample report. Clicks on lines log `[mock] report <id>`. Used for the screenshots in Chromium and WebKit.

### Release build

- Page: `tests/reports-release-build.test.ts`, as for the Requests tab, runs `vite build` into a temporary folder and checks the JS has none of: the commands and events (`reports_list`, `reports_open`, `reports_link_skill`, `reports-changed`, `report-close-requested`), the window's root class `report-app`, and the layout's `source_lines` rule; and that a dev-flavoured build has all of them. The window is imported statically in `boot.tsx` behind the switch: a dynamic `import()` in a dropped branch still left its chunk in the output (Rollup emits it before tree-shaking)
- Rust: the module and its commands exist only under `debug_assertions`, and start only when the app's identifier is the dev one (`…tomarigi-desktop.dev`), since the verify build (`scripts/build-verify.sh`) is `tauri build --debug` too and isn't a dev run. The release workflow (`release.yml`), after `tauri-action`, checks the built binary has no `tomarigi-report` and no `[reports]` and fails otherwise; the same check is `tools/release-binary-check.sh <binary>`, run once by hand on a local `cargo build --release` in the Checks. A unit test can't see the release binary, so these are the checks

### Where each requirement is met

| Req | Where |
|---|---|
| R1 | `REPORTS_ENABLED` (page), `#[cfg(debug_assertions)]` (Rust), the two release checks above |
| R2 | `reports_link_skill` (Linking the skill), Claude Code roots the app watches + `~/.agents/skills` |
| R3 | `meta.json`'s agent and session id; `reportOwner` (bird, chick from its transcript, else folder) |
| R4 | `reportLines` and `report-lines.tsx` in the Garden (3 + 「ほか N 件」) and the Concierge tab (all); shown without a provider; readout once |
| R5 | lines as links, `fade-target`, `stopPropagation`, `reports_open` brings an open window to the front |
| R6 | `report-app.tsx`: markdown-it without HTML, comments on selections, edit / delete, note, one send |
| R7 | `locate` / `narrowToQuote`, the JSON above (`closed` when closed without sending) |
| R8 | `CloseRequested` held only when the user closes, dialog send / discard / keep writing |
| R9 | `draft.json`; quitting writes nothing, so the report waits on; waiter checked every 3 s; withdrawn state with "Copy all"; `reports_send` checks the waiter first |
| R10 | the command writes `replaced` only into older folders of the same agent, session and `realSource` |
| R11 | `handler.json` freshness checked by the command, fails at once |
| R12 | `handler.json` taken by the first dev run; the second logs and waits to take over |
| R13, local and remote shown | "Images": `imageSources` / `classifySource` in the command and the window alike; local copied, `https://` (and `http://`, `data:`) downloaded or decoded into `<id>/images/` |
| R13, taken at send, nothing loaded at read | taken before `meta.json` is written; the window reads only `reports_image(id, file)` (file name pattern, plain file, the report's folder); blob URLs; CSP meta `img-src blob:` as a second guard; HTML off |
| R13, what can't be taken | `failed` reasons in `images.json` (missing, not an image, download failing, over 15 s, over 10 MB, past 50 MB), shown as alt text and a dimmed note in every locale; the send goes on |
| R13, five kinds, SVG never inline | `sniffImage` from the bytes; SVG only as `<img>` |
| R13, audio and video as players, written as an image | "Audio and video": `sniffMedia` decides image, audio or video by the bytes; `<audio>` / `<video>` with controls |
| R13, audio and video taken at send, only copies played | the same taking into `<id>/media/`; the window reads it only through the `tomarigi-report` scheme (debug only, known reports, file-name pattern, ranges) |
| R13, no sound until play is pressed | no `autoplay`, no `play()` in the page, `preload="metadata"` |
| R13, formats both engines play | the table, checked by playing each kind in the dev run (WKWebView) and Chrome; `unplayable` when a file of a listed kind still fails |
| R13, 200 MB, 500 MB, 120 s | limits by kind, the image limits once the first bytes say image; reasons by kind in every locale |
| R13, links only on click | as before: clicks cancelled, opened with the opener |
| Basic: files only, 0700 / 0600 | The folder |
| Basic: 1 MB | the command's `too-large` |
| Basic: how much is kept | folders deleted on result, on withdrawal with no window, and at launch |
| Basic: not through the AI | lines built by the app, not in the concierge's input |
| Basic: how the agent waits | `SKILL.md` |

### Tests

- Unit (`tests/reports.test.ts`): `reportLines` (0, 1, 3, 5 reports: 3 lines and 「ほか 2 件」), `reportOwner` (bird, chick found, chick not yet found, no bird, Codex), `narrowToQuote` / the location cases above, the result JSON (`sent` with and without lines, `closed`), `copyAllText`
- Command (`tests/reports-send.test.ts`, with a temporary reports folder via `TOMARIGI_REPORTS_DIR`, debug and test only): no dev run fails at once; a stale handler fails; too large; the same file again replaces, another file from the same session doesn't; prints the result and deletes the folder
- Images, unit (`tests/report-images.test.ts`): `imageSources` (inline, reference, title, the same image twice, `file://`, inside a link), `classifySource` (relative, absolute, `~/`, `file://`, percent-escapes, `https://`, `http://`, `data:`, `ftp:`), `sniffImage` (each of the five, SVG after a declaration / comment / doctype, HTML, text, a PNG named `.jpg`), and `renderReport` with images (kept → `<img src="blob:…">`, each failure → alt and note, no `images.json` → alt alone; never an `<img>` with any other `src`)
- Images, command (`tests/report-take-images.test.ts` for `takeImages`, as a table; `tests/reports-send.test.ts` for the files the command writes and their modes). `takeImages` takes the limits as an argument, defaulting to the ones above, so the test passes a short download time instead of waiting 15 s: a local relative, absolute and `~/` image taken; missing; not an image; over 10 MB; past 50 MB for the report (sparse files, so the total is reached without writing 50 MB); a download taken, a 404, a slow one over 15 s, one over 10 MB with and without `Content-Length`, a body that isn't an image; `unsupported`; the send goes on in every case; `images.json` and the files match, 0600. Downloads hit a fake server started by the test on `127.0.0.1` (`Bun.serve`, routes for each case), never the network
- Rust unit tests: the link decision (missing, our link, a link to nothing, a folder, a link elsewhere), the handler decision (none, stale, live other, self), `reports_image`'s file-name check (`1.png` ok; `../x`, `a/1.png`, `1.exe`, `1.png.tmp`, empty refused)
- `tests/reports-release-build.test.ts` (above)
- Checks with the real dev run, from Claude Code and Codex (the list in Requirements), plus: quit the dev run with a report window open and comments written, and see the agent still waiting (nothing printed), the line back with the next dev run, and the comments back in the window; screenshots with `tools/report-window-shot.mjs` (mock, every state, two widths, Chromium and WebKit, `mockReport=images` among them); a report with a local PNG, an SVG, a remote image and a missing one sent from Claude Code and from Codex (outside its sandbox) to the dev run, the window seen with `screencapture`

## Not in it (for now)

- Reports in a released build, and from agents other than Claude Code and Codex
  - When it goes into a released build: the skill is bundled inside the app (the .app's Resources, the install folder's resources on Windows and Linux), so the skill and the app update together and their file formats never differ; the app links it into the agents' skill folders only when the user turns it on with a button in the settings, never on its own (Claude's proposal; the user: 「うん、それはおれもおもってた。明示的に使用する人がボタンを押す形で、あってる」). Before building it, check each agent's official docs for how a skill is registered. Distributing the skill apart from the app (e.g. as a Claude Code plugin) was not taken, since the skill and the app could then be of different versions (Claude's own decision)
- Several rounds on one report (the window reloading the agent's edits, sending again); the agent sends a new report instead
- A mark on the session's bird for a waiting report, or a chirp; the concierge's line and its readout say it. While the floating window is hidden (menu bar only), nothing shows that a report has come, as with the concierge's advice
