# tools

Tools for checking the app's behavior by hand or from an agent. Not part of the build.

## Playwright

The tools that open the app's pages in a browser (the checks, shots and measures here, and scripts/gallery/) use
Playwright, which isn't a dependency of this repo. Install it outside the repo and pass its path as `PLAYWRIGHT`:

```sh
mkdir -p /tmp/pw && (cd /tmp/pw && bun add playwright && bunx playwright install chromium-headless-shell)
```

`CHROME=<path>` uses that Chromium instead of the one matching the Playwright version. To run the mock without a dev
server or port, build it once and pass the output as `DIST`. A tool here that opens the mock takes `DIST` and its own
origin from `mockSite` in mock-browser.mjs, and stops without `DIST`; the report window's tools need the
`NODE_ENV=development` build (report-window-shot.mjs's section). scripts/gallery/ uses the dev server at 4842 without
`DIST`, and heap-mock.mjs always does:

```sh
bunx vite build --outDir /tmp/tomarigi-desktop/dist
```

What these tools share is in mock-browser.mjs: launching the browser, serving `DIST` (paths without a file get
index.html, as the dev server does), no calls to api.github.com, the mock's address (`/?mock=1&panel=0&…`), and saving
the Garden's positions as a drag does. That last one runs the app's own `saveGardenPositions`
(src/lib/garden-layout.ts), bundled with `bun build` when a tool starts and loaded into the page, so the tools don't
keep their own copy of the database's names. `bun` has to be on the PATH. The report tools' table of checks
(`checkTable`: a row per check, a scene that throws is a failed row and the others still run) and opening the mock's
report page (`openMock`) are there too, with, for the tools that print a line per check, that line (`lineCheck`:
`OK|NG <engine>: <what>`, the count of NG in `check.failed`) and the results the mock logs as sent (`recordSent`).
Shooting a list of the mock's pages (`shootMocks`) and reading a shot's pixels (`addPngReader`) are there as well.

## chatgpt-dot-replay.ts

Reads the ChatGPT desktop app's real log files of one launch (the files of one day folder whose name carries the
launch's pid) and the dot's status file `~/.tomarigi/dots/status.jsonl` through the app's own `DotLaunch`, `dotTail`,
`deriveState` and `deriveSessionEvents` (src/lib/chatgpt-dots.ts), and prints each dot's state and its last events as
of `--at` (default now; lines after it are left out, so a past moment can be replayed from today's files). `--from`
is the time Tomarigi started (default the launch's first line). Use it when a dot's bird is reported wrong: replay
the moment of the report, then check the change gives what the user expected. Read only.

```sh
bun tools/chatgpt-dot-replay.ts ~/Library/Logs/com.openai.codex/<yyyy>/<mm>/<dd> <pid> --at <ISO time> --from <ISO time>
```

## chick-scan-measure.ts

Runs the app's own `scanChicks` (src/lib/session-chicks.ts) on a real parent transcript and its `subagents/` folder,
and prints how many chicks came out in each state, the ones still working, the time of the first scan and of a
second, incremental one, and the peak RSS. Use it to check a change to how chicks are judged done, or what reading
their completion records costs, on a parent with many chicks. Files are read through stand-ins backed by node:fs
instead of Tauri's `fs_read`. Read only.

```sh
bun tools/chick-scan-measure.ts ~/.claude/projects/<project>/<session id>.jsonl
```

## ignored-test-scan.ts

Not run by itself. What `child-brief-measure.ts`, `launch-link-measure.ts` and `llm-regression/collect-watch-replies.ts` share: `runIgnoredScan` runs one of the
app's ignored Rust tests (`cargo test --lib <test> -- --ignored --nocapture`, so `cargo` has to be on the PATH) with the
transcript paths in an environment variable and reads the `<tag>\t<path>\t<json>` lines it prints; `jsonlFilesIn` lists a
folder's transcripts (collect-watch-replies.ts uses only that).

## child-brief-measure.ts

Counts, over the transcripts in one project folder, the sessions another session started (`isChildSession`) whose first
prompt the Requests tab read as a typed message, before and after `withoutChildBrief`, the user's later typed messages
in them that stay rows, and the other sessions whose first prompt stays one. The first prompt is read by the app's own
`read_first_prompt` through the ignored Rust test `print_first_prompts` (so `cargo` has to be on the PATH), the typed
messages by `readTypedInRange`. Prints counts only. Read only.

```sh
bun tools/child-brief-measure.ts ~/.claude/projects/<project> --since 2026-12-02T00:00:00+09:00
```

## launch-link-measure.ts

Counts, over all the transcripts of the given Claude Code config folders, the sessions another session started in a
terminal (`isChildSession`) that `launchLinks` (src/lib/launch-links.ts) links to a parent from their start, by command
and by prompt, how many of those links join two sessions that never exchanged a message, and why the rest aren't linked
(the prompt names no running session, two or more, or one that wasn't at work at the child's start). The traces are read
by the app's own `scan_peer_names` through the ignored Rust test `print_peer_scans` (so `cargo` has to be on the PATH);
which sessions ran at a child's start, their names and start times are rebuilt from the transcripts (see the file's
head). `--details` writes the links to sessions never messaged and the children whose named session wasn't at work, with
names and prompt lines from the transcripts: keep that file under /tmp, not in the repo. Read only; takes a few minutes
over a thousand transcripts.

```sh
bun tools/launch-link-measure.ts ~/.claude ~/.claude2 --details /tmp/tomarigi-desktop/launch-measure-details.txt
```

## codex-child-measure.ts

Counts, over the Codex rollouts of the given sessions folders, the conversations the app's own `CodexChildren`
(src/lib/codex-children.ts) takes as started by another one (the ◎ in the Concierge tab; docs/design/watching.md "Codex
conversations in separate terminals"), and the ones it doesn't take whose first instruction names an older
conversation's id. `--details` writes the text around those ids, to read by eye why each one was left out: keep that
file under /tmp, not in the repo. Read only; about a minute over 500 rollouts.

```sh
bun tools/codex-child-measure.ts ~/.codex/sessions --details /tmp/tomarigi-desktop/codex-child-details.txt
```

## requests-replay.ts

Replays the Requests tab's list for one Claude Code session: loads the app's kept list from a copy of its WebKit
IndexedDB file through `parseKeptRequests`, reads the session's typed messages as a session first seen is read, then
runs the polls' `addTypedRows` / `sentAsk` / `applySentAnswer` (a stand-in answer, no provider) until nothing is left
to send. Prints the session's rows by state before and after loading, the typed rows of each poll and the messages each
ask would send, as ids and times only. Copy the `.sqlite3` with its `-wal` and `-shm` first; the app's file isn't
opened.

```sh
bun tools/requests-replay.ts /tmp/tomarigi-desktop/idb/IndexedDB.sqlite3 ~/.claude/projects/<project>/<session id>.jsonl
```

## close-pane-check.mjs

Run `node tools/close-pane-check.mjs --timing` with PLAYWRIGHT set to check overlapping polls,
immediate dismissal, failure and retry in WebKit without accessing a terminal.

Check the Codex close action in headless WebKit with a real, idle Ghostty pane on macOS.
Pass the absolute path of the session's rollout and the terminal Codex PID as the two arguments to
`node tools/close-pane-check.mjs` with `PLAYWRIGHT` set as above. The page uses the concierge's real hook and
report lines. The test supplies a positive answer in isolation, calls the read-only Rust integration test for the
page's target, and intercepts the click. No live request is changed. To **close a disposable test pane**, append
`--close-test-pane TERMINAL-ID`. Only this mode sends the verified target back to Rust for a real close.
Confirm afterwards that Ghostty removed just that pane.

## concierge-tab-shot.mjs

Shoots the mock's Concierge tab at given window widths (default 340px and 260px) for a UI check of its bubble: the
suggestions and the state lines. By default the scene has a session needing a reply, finished ones, a working one and
a long name that wraps (`preset=same-project`), in Japanese. Needs a `vite build` output (`DIST`) and Playwright
("Playwright" above); no dev server or port.

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/shots \
  node tools/concierge-tab-shot.mjs
```

Env: `WIDTHS`, `HEIGHT`, `QUERY` (another mock scene; `preset=concierge-long&tab=concierge&concierge=` has state lines
long enough to be cut at 3 lines; `preset=concierge-mixed&tab=concierge&concierge=` has Japanese lines with a long run of
English words, which should wrap between the words), `SHOT_LANG=en`, `NAME` (the files' prefix), `LABEL` (drawn at
the top left of each image, to tell shots apart), `REST=1` (at rest), `CSS` (a style sheet added to the page, to try a
value before writing it, e.g. `CSS='.concierge-status-lines { --dot-nudge: 1px }'`). `WAIT` (the selector waited for, default the tab's bubble; `.garden-node.concierge` with `QUERY='preset=same-project&concierge='` shoots the Garden), `CLICK` (a selector clicked before the shot, e.g. the header's mute button). Writes `<OUT>/<NAME>-<width>.png` at `DPR`. It also prints the gaps between the bubble's line boxes: two suggestions, the suggestions and the state lines, two state lines. And the bubble body's padding as laid out, with how far the ink of everything in it (text, underlines, dots) is from each of its edges, and from the lowest box in it (the setup note's button) to its bottom, in CSS px (docs/design/concierge.md "Concierge", the bubble's own padding). `QUERY='preset=concierge-one&tab=concierge&concierge='` has one suggestion and one state line, with `&conciergeSuggestions=none` one state line only, and without `concierge=` (`preset=concierge-one&tab=concierge`) the bubble shown without a provider.

`ENGINE=webkit` shoots in Playwright's WebKit, the engine of the app's WebView on macOS (`bunx playwright install
webkit` in the Playwright directory); the default is Chromium.
`DPR=1` shoots at 1x (a display without Retina); the default is 2.
Run both: a dot on a fraction of a px is rounded to device px differently at each.
It also prints each suggestion and state line as laid out, its lines joined by ` / `, with `MID` in front when a line
breaks between two kanji or kana with no phrase break (U+200B) there (`SPC` when it breaks at a space right before a
kanji or kana with none, 「README / を」), and writes the same to `<OUT>/<NAME>-<width>-lines.txt`
(docs/design/concierge.md "Concierge": a Japanese line breaks only between phrases).

After each shot it prints, per state line, how far the vertical center of the dot's ink (the pixels it paints) is
from that of the ink of the lowercase x-height letters (a c e m n o r s u v w x z) on the line's first line, and from
that of its kanji and kana (dot minus text; plus is lower), in device px (at `DPR`) and CSS px, and writes it to
`<OUT>/<NAME>-<width>-dots.txt`. Against the x-height letters, every line should be within ±0.5 device px in WebKit
(the dot sits at their middle, docs/design/concierge.md "Concierge"; the kanji and kana come out about 1px above it). Ink, not
the text's box: the box is the UI font's ascent to descent (SF, the first of `-apple-system`, with a tall ascent), so
its middle is above where the letters are. Each file's first line names the font the Japanese is drawn in (by
comparing a canvas drawing against candidate fonts) and the primary font's ascent and descent. The ink comes from three
shots of the page: nothing on the lines drawn, only the dots, only the text.

For each child's dot (◎) it also prints, from the coverage across and down the dot's middle, how far the filled
center's middle is from the ring's (device px; 0 is centered) and the gaps between the ring and the center on each
side, and writes the children's dots blown up side by side to `<OUT>/<NAME>-<width>-child-dots.png`. The center should
be within ±0.5 device px of the ring's middle at `DPR=1` and `DPR=2` in both engines (scene with children:
`QUERY='preset=concierge-children&tab=concierge&concierge='`).

## session-name-shot.mjs

Shoots the display names told apart by their end (「app (Sakana Code)」「design-system-tokens 2」,
docs/design/display-names.md "Display names") in Perch, Recent activity and the Garden of the mock, in Chromium and
WebKit at a narrow and a wide window, and prints each name as laid out: the width it has, its start's and end's widths
against their text's, and which are cut with "…". A line starts with `NG` when a name is cut although its two parts'
text would fit in its width, or although its line has empty room after it (`room`; a fixed cap in px such as the
Garden's 110px isn't counted); the tool then exits 1. Same `DIST` and `PLAYWRIGHT` as above.

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/name-shots \
  node tools/session-name-shot.mjs
```

Env: `ENGINES` (default `chromium,webkit`), `PRESET` (default `same-project-folders`: the same project in three agent
folders, a longer one in two, and a long one numbered), `SCENES` (`tab:width,…`, default
`perch:260,perch:480,events:260,events:480,garden:340,garden:600`), `HEIGHT`, `SHOT_LANG`, `DPR`. Writes
`<OUT>/<tab>-<engine>-<width>.png` and `.txt`.

## concierge-image-shot.mjs

Shoots the concierge's own image (docs/design/concierge.md "Concierge", issue #42) in the mock for a UI check: the
settings section before an image, the part-shown editor as opened and after moving and resizing the square, after "Use
this image", each refusal, a look of "own" with no image (the owl), and the image where the concierge is shown (the
Garden, the Concierge tab, the Perch line, the tab row). Needs a `vite build` output (`DIST`) and Playwright
("Playwright" above); no dev server or port.

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright IMAGES=<folder> \
  OUT=/tmp/tomarigi-desktop/concierge-image-shots node tools/concierge-image-shot.mjs
```

`IMAGES` is a folder with the files picked: `wide.jpg` (a wide photo), `transparent.png` (transparent around a shape),
`bounce.gif` (animated), `logo.svg`, `notes.png` (text named .png) and `tiny.png` (8×8). The mock takes them through the
page's own file input (the app's file dialog is Rust's), so the kind and size checks are the mock's copy of Rust's.
Env: `LANGS` (default `en,ja`), `SIZES` (window sizes, default `760x560,560x420`), `ENGINE` (default `chromium`;
`webkit` for the app's engine), `OUT`. It prints each shot's path, and whether two shots of the Garden 400 ms apart
differ while the GIF is the concierge (it should: the GIF moves).

## llm-regression/

The LLM regression test (docs/design/llm-regression-test.md "LLM regression test"): runs the turn verdict and the concierge on the scenes
in `cases.ts` with real models and prints the pass rate per scene and provider. Not part of `bun run test`; run it
when `bun run test:llm:needed` says a change can change its results.

```sh
bun install                                   # once: zod and typescript-6 come from the dev dependencies
bun run test:llm:needed                       # "run" with the declarations a change touched, or "not needed"
set -a; source .env; set +a; bun run test:llm # every provider that can run, 8 runs a scene
bun run test:llm -- --dry-run                 # requests and rough input tokens per provider, no API call
bun run test:llm -- --dump-bodies /tmp/tomarigi-desktop/llm/bodies.json   # every scene's request bodies, no key or API call
bun run test:llm -- --baseline /tmp/tomarigi-desktop/llm/llm-regression-<label>.json   # before → after, NG on a drop
```

- `run.ts` sends the app's own requests: `summarizeTurn` / `turnPayload` (src/lib/summarize.ts) and `askConcierge` /
  `buildConciergePayload` (src/lib/concierge.ts), through `judgeRunnerFor` (src/lib/ai-judge.ts), so the prompts,
  schemas, models, request bodies, the reading of answers, and the checks after the answer (dropReason) are the app's.
  Only the transport differs: `transport.ts` posts the bodies with fetch to the URLs, headers, and timeouts of
  src-tauri/src/keys.rs, with keys from the environment instead of the Keychain
- Options (flags, or the env in brackets): `--providers openai,anthropic,local` (`LLM_PROVIDERS`; default all three),
  `--runs 8` (`LLM_RUNS`), `--cases a,b` (`LLM_CASES`), `--min-pass 0.75` (`LLM_MIN_PASS`: a scene under it is NG),
  `--baseline <json>` (`LLM_BASELINE`), `--label <name>` (`LLM_LABEL`; the result's file name), `--dry-run`. Keys:
  `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`. Local: `LOCAL_BASE_URL` (default `http://localhost:11434/v1`) and
  `LOCAL_MODEL` (default `qwen2.5:14b-instruct`). The environment is checked with zod at start; a key that doesn't
  look like one stops it. Pass keys as environment variables; don't print them
- A provider without a key, a Local server that isn't running or doesn't have the model, or Local while memory pressure
  is at warning or above is printed as `not run (<why>)` and shown as `not run` in the table; the others still run.
  Providers run side by side, one request at a time each
- Prints one line per scene and provider as it goes, the table (`passed/runs`, or `before → after` with a baseline),
  the tokens the API counted per provider, how many concierge answers per provider had no advice and no suggestions
  (`<provider>: N/M concierge answers with no advice and no suggestions`, with `(baseline N/M)` when the baseline has
  the count; each row of the json carries it as `empty`), and an `NG` line for each scene under `--min-pass` or below
  its baseline.
  Exits 1 when there is any. A turn scene's answer also has each request's own asking (`[summarize_turn_line.asking=…
  confirm_turn_asking.asking=…]`), to tell which of the two said no. Every answer of every run is written to `$OUT/llm-regression-<label>.json` (`OUT` defaults
  to /tmp/tomarigi-desktop/llm); pass that file as the next run's `--baseline`
- When `test:llm:needed` says run but the change may not touch what is sent, dump the bodies on the base commit and on
  the change (`--dump-bodies`, per provider in `--providers`, default all three) and compare them: identical bodies
  can't change an answer, and the checks after the answer (`dropReason`) read the same payload. Run the copy of
  run.ts with the option on the base commit if that commit's run.ts doesn't have it
- `cases.ts` is the table: turn scenes (`user`, `reply`, and the `want`ed asking / continuing / abusive; fields left out
  aren't checked; `lineMustNot`, a pattern the speech bubble line must not match) and concierge scenes (sessions as the
  app's SessionView, and a `check` on the answer). A scene's own `runs` and `minPass` replace `--runs` and `--min-pass`
  when they are stricter, for a misjudgment that comes only now and then. A scene keeps only the shape of a real reply
  that decides the verdict; what the work was about is made up. Never point a scene at a local transcript or log, keep
  new scenes free of anything from another project (names, features, issue numbers, files, amounts, counts, URLs,
  accounts, ids), and have the table checked for privacy by subagents twice before committing it
- `needs-run.ts` finds what the test reaches: every top-level declaration that tools/llm-regression/ uses, followed
  through the TypeScript checker into src/. A change inside one of them, to the test's files, or to
  src-tauri/src/keys.rs (whose URLs, headers, and timeouts `transport.ts` copies; `tests/llm-transport.test.ts` checks
  they match) prints `run` with the reasons; otherwise `not needed`. The base is the merge base with the branch's
  upstream, or origin/main when it has none (or the first argument), so commits not pushed yet count; the working tree
  and untracked files count too
- `run.ts` exits 1 when a scene is NG, when no provider ran, or when a provider in `--baseline` didn't run this time

## report-app-shot.sh

Where it runs (the user's decision, 2026-12-20: 「じどうそうさのちぇっくはm2でできない？」 then 「やって」): everything
that puts an app window on screen (`shot`, `run`, `send`, and computer use on those windows) runs on the M2 Mac mini
(`ssh -4 m2`, the checkout `~/Dev/tomarigi-desktop-check`), never on the Mac the user works on, where its windows
came up over the user's work again and again. On the user's Mac, take what can be taken without a window: the browser
mock in headless WebKit or Chromium. How the M2 is set up: `/tmp/tomarigi-desktop/m2-check-prompt.md` on the M2 and
issue #66. Ghostty is installed there too (`brew install --cask ghostty`, 1.4.0, 2026-12-20; R22's check of a press
going to a Ghostty pane, the parent's decision), besides Terminal.app; `open -na /Applications/Ghostty.app --args
--command=<script>` opens a window whose pane runs the script, and ⌘D (`ui-drive-build.sh run --on <Ghostty's pid> key 2 cmd`) splits it
(the new pane runs the same script). Its first launch asked the person at the M2 to confirm opening an app from the
Internet, and a build's first press on a Ghostty pane asks for the permission to control Ghostty. macOS's
notifications can stay at the top right (window-spaces: a 「通知センター」 window, layer 23, the whole screen): a press
there opened System Settings, so move a window whose button is there before pressing

From `ssh`, read the windows only with `window-spaces.swift` and press only with `ui-drive` (below); don't run
`osascript` (System Events, AppleScript to any app) or anything else that asks macOS for a permission. Such a call puts
a permission dialog for `sshd-keygen-wrapper` on the M2's screen, which the user then has to answer, and while it is up
the presses `ui-drive` sends don't reach the app (seen on 2026-12-20: an `osascript` asking System Events for the
report window's elements waited 2 minutes, timed out with -1712, and the presses meanwhile did nothing). That call left
`sshd-keygen-wrapper` allowed under Privacy & Security > Automation on the M2, and it is kept (the user's decision,
2026-12-20, 「おすすめで」: only holders of the user's key can `ssh` in, so it adds little risk): its switch in System
Settings doesn't turn off, and `tccutil reset AppleEvents com.apple.sshd-keygen-wrapper` fails with "No such bundle
identifier" (a lone program, not an app), so taking it off would take every app's Automation permission off at once. `screencapture`
from `ssh` fails too (`could not create image from window`: the screen-recording permission isn't `sshd`'s), so with
no shot, what happened is read from the waiting command's output, the reports folder (`~/.tomarigi/shot/reports/<id>/`,
its `draft.json`) and the app log (`~/Library/Logs/tomarigi-desktop/app-log.txt`), and the look from the headless
mock's shots.

A debug build (the verify .app too) started with `TOMARIGI_SHOT_ON_FILE=<path>` draws its own report windows, which
needs no permission: put a file at that path that holds where to write (`<out>`; make it elsewhere and `mv` it there), and
the page of each report window and of the settings goes to `<out>-<window>.tiff` (`sips -s format png` turns it into a
PNG), and Hatobumi's menu bar icon as it is drawn then to `<out>-icon.tiff`. The page only, without the title bar.

Before putting a window up, sending a press or a key, or writing the clipboard there, see whether someone is at work on the
M2 (`ps` for other checks and agents, `window-spaces.swift <pid> order` for the windows), and wait when so. An app copied
there can bring up the Keychain's question as it starts, which takes every key until it is answered: start it with
`TOMARIGI_KEY_BACKEND=webview` (`open -n --env …`), which doesn't read the Keychain.

Shoots the report window's mock in a report window of the app itself (Tauri's web view, macOS), not in a browser: the
web view's text widths differ from a browser's, so lines wrap and buttons line up differently
(docs/design/reports.md "Shooting it in a report window"). A debug build started with `TOMARIGI_REPORT_MOCK=<query>`
opens one report window on `index.html?view=report&mock=1&<query>`, built as a click builds one, sized by
`TOMARIGI_REPORT_MOCK_SIZE=<w>x<h>`. It runs beside your own dev run: its own identifier
(`net.mohtech.tomarigi-desktop.shot`, so the single-instance plugin doesn't hand it over, its data folder is its own and
it links no skill), dev server port 4843 and Cargo target folder `/tmp/tomarigi-desktop/target-shot`:

```sh
sh tools/report-app-shot.sh build     # once; later runs rebuild what changed
sh tools/report-app-shot.sh serve     # the checkout's dev server on 4843, left running
sh tools/report-app-shot.sh shot list 1200x720 'mockList=sample,gallery,withdrawn'
sh tools/report-app-shot.sh shot list-narrow-open 600x640 'mockList=sample,gallery,withdrawn&mockListOpen=1'
```

Each shot starts the app, finds the report window's number by the app's pid and the title's ` — `
(`tools/window-number.swift`, `CGWindowListCopyWindowInfo`), waits `SHOT_WAIT` seconds (3) and takes
`screencapture -x -o -l <number>` into `/tmp/tomarigi-desktop/report-app-<name>.png`, then quits the app. The mock's
list (R21): `mockList=<kind>,…` newest first, `mockShown=<n>` the row shown, `mockListOpen=1` the list open over a
window under 960 px, `mockEnd=sent|closed|askedToClose` the row shown ended at once (the notice above the next one's buttons), `mockTitle=<text>` the
first row's title (a long one, to see the notice cut it after two lines).
In a worktree under `.claude/`, the dev server doesn't see changes (vite.config.ts ignores `**/.claude/**`): start
`serve` again after a change

Two worktrees shooting at once each take their own port, target folder and identifier (a build with the same
identifier hands its launch to the one running, and the shot goes to the other worktree's app): `SHOT_PORT`,
`SHOT_TARGET`, `SHOT_SUFFIX` (the identifier `net.mohtech.tomarigi-desktop.<suffix>`, data in `~/.tomarigi/<suffix>/`),
given the same to `build`, `serve` and `shot`. `SHOT_LANG=en|ja|…` starts the app with that language
(`-AppleLanguages`), which the page's `navigator.language` follows; `SHOT_DIR` is where the shots go. R22's mock
(docs/design/reports.md "Going to the session's pane (R22)"): `mockReach=<open|ended|unknown|none>,…` by row,
`mockWent=pane|app|none|silent` the answer to a press, `mockPress=1` pressed as the window opens.
A debug build started with `TOMARIGI_GO_PROBE=1` hides the floating window, switches to the standard mode and back,
asking its page to go to a report no one has at each step, and logs whether it answered
(`[go-probe]`, `[reports] … the main window answered`); it moves the app's windows, so not while someone uses the screen

With real reports (R21's checks, docs/design/reports.md "Step 2: one window"), never touching your own dev run's reports:

```sh
sh tools/report-app-shot.sh send-build                       # the real command, built to send to this build's folder
sh tools/report-app-shot.sh run                              # the app without the mock (leave it running, with serve)
sh tools/report-app-shot.sh send codex-a /path/to/report.md  # in the background: it waits and prints the result
```

`send` runs the command from `/tmp/tomarigi-desktop/report-sessions/<session>/` with a made-up Codex thread id that no
session has, so the report has no bird and is named by that folder. `run` wraps the build as
`/tmp/tomarigi-desktop/shot-app/tomarigi-shot.app` (`report-app-shot.Info.plist`; with `SHOT_SUFFIX=<s>`,
`/tmp/tomarigi-desktop/<s>-app/tomarigi-<s>.app` with the identifier `net.mohtech.tomarigi-desktop.<s>`) and opens it
through Launch Services, so computer use can find it; computer use lists it only in the normal window mode
(`windowMode: "normal"` in its settings file), not in floating mode. Its settings and reports are the shot build's own
(`~/.tomarigi/shot/`, or `~/.tomarigi/<s>/`), so R17
is turned on in its settings window or file. `wrap [binary]` only makes the wrapped app, from the build or from the binary
given, and `places` prints its path and the data folder, for the other tools

## closable-app-check.sh

A report whose session can already be closed, in the app itself with real Claude Code and Codex sessions
(docs/design/close-requests.md, F11). On the check machine only (above, "Where it runs"). It **closes panes**: it opens a
Ghostty of its own and only sessions in that one send to its app, whose data folder is its own (`~/.tomarigi/closable/`).
Run `panes` before and after every press and compare: only the pane of the report pressed may be gone, and its tty must be
in `/tmp/tomarigi-desktop/closable/opened`, the list of the panes the script opened. The sessions are
real ones of your account; their prompts are small. The Codex ones run in a folder Codex already trusts there
(`CLOSABLE_CODEX_CWD`, by default `~/Dev/tomarigi-desktop`). Codex names a conversation after its prompt, so an earlier
check's conversation can have the same name, and on a shared server its pane then can't be told: `codex archive <id>` first. The app asks for the permission to control Ghostty the first time, which
the person at that Mac gives; it is signed with a certificate, so a rebuild doesn't ask again.

```sh
SHOT_SUFFIX=closable SHOT_PORT=4853 SHOT_TARGET=$PWD/src-tauri/target sh tools/report-app-shot.sh build       # and send-build
NODE_ENV=development bunx vite build --outDir /tmp/tomarigi-desktop/dist-closable
DIST=/tmp/tomarigi-desktop/dist-closable sh tools/closable-app-check.sh place <host>
# there, as /tmp/tomarigi-desktop/closable/check.sh:
sh check.sh serve &  sh check.sh app
sh check.sh open claude          # then `next stay` and ⌘D for the pane that must stay
sh check.sh panes; sh check.sh state; sh check.sh shot ready
```

## window-spaces.swift

Where a process's windows are, without computer use (which takes the screen): each window's number, layer, whether it
is on screen in the Space in view, bounds and title, then the app in front (macOS, `CGWindowListCopyWindowInfo`).
Used to see where a report window opened by itself shows (R17, R21) and whether the front app changed:

```sh
swift tools/window-spaces.swift <pid>
```

`onscreen=false` is a window on another Space or ordered out; the two can't be told apart from here.

`swift tools/window-spaces.swift <pid> order` then prints the windows on screen from front to back (layer, owner,
bounds; the process's own marked `<-`), to see whether a report window went behind another app's window that was
pressed (R17, "never kept above other apps' windows").

## ui-drive.swift, ui-drive-build.sh, ui-target.swift

Presses, drags and keys on the check machine from `ssh`, without computer use, whose app approval lasts one session
(the user found approving it each session too much, 2026-12-20, and chose this). It posts mouse and key events to the
window server (`CGEvent`); coordinates are the bounds `window-spaces.swift` prints. macOS drops the events of a process
without the Accessibility permission ("Device Control and Data Access" on macOS 27), and one started from `ssh` or by
Terminal's `do script` was dropped too (seen on the M2, 2026-12-20: the pointer didn't move), so it runs as a small app,
which `open` starts as its own process and which holds the permission itself:

```sh
sh tools/ui-drive-build.sh build             # ~/check-tools/UIDrive.app; once, then only when ui-drive.swift changes
sh tools/ui-drive-build.sh run trust         # lists it for the permission; the user turns it on, once, on that Mac
sh tools/ui-drive-build.sh run pos           # where the pointer is
sh tools/ui-drive-build.sh run --on <pid> drag 580 214 680 314
sh tools/ui-drive-build.sh run --on <pid> click 400 300
sh tools/ui-drive-build.sh run --on <pid> key 13 cmd    # ⌘W
sh tools/ui-drive-build.sh run --on <pid> key 13 cmd+shift   # ⇧⌘W (cmd, shift, alt, ctrl, joined by +)
sh tools/ui-drive-build.sh run --on <pid> key 48        # Tab (36 Return, 53 Esc)
sh tools/ui-drive-build.sh menu-icon <pid> <log>        # Hatobumi's menu bar icon, in a debug build
sh tools/ui-drive-build.sh run front net.mohtech.tomarigi-desktop.shot   # brings that app to the front
sh tools/ui-drive-build.sh run ax <pid>      # its focused window's close button (centre) and the focused element
```

`--on <pid>` names the process the press or key is for, and without it nothing is sent. Right before sending,
`ui-target.swift` reads the window list, and when another process would take it, nothing is sent, the exit status is 1
and what is there is printed:

- `click`, `drag`: the window on top at the point (at both ends of a drag), open menus included
- `key`: the open menu if there is one, whichever app is in front; else the app in front. So the keys that move in a menu
  are given with the pid of the menu's app
- `menu-icon`: a menu bar icon is in no list of windows, so its app writes its place to its log each time it moves (a debug
  build of Hatobumi, `[menu] icon of <pid> at …`). When the press doesn't open that app's menu the exit status is 1, and
  whatever opened instead is printed and closed with Esc. When nothing opened no Esc is sent, as the app in front
  would take it

Read what one press did before sending the next: no two at once (a second one is refused while one is being sent) and
none joined to another in one command. Windows and icons move meanwhile, and keys sent after a press that
missed go into whatever it opened.

`ui-target.swift` is compiled again by itself when it changes, and needs no permission.

Full screen from `ssh` (seen on the M2, 2026-12-20): pressing a window's green button (`click`, at the close button's x
+ 40) enters full screen; ⌃⌘F (`key 3 ctrl+cmd`) did nothing, and the green button pressed in full screen didn't leave
it; Esc (`key 53`) took TextEdit out of it. If the presses stop reaching any window, look for a `WindowManager` window
at layer 18 over the screen in `window-spaces.swift … order`: that is Mission Control, which takes every press until
Esc. A report's line in the floating window can be pressed without knowing where it is drawn: start a debug build with
`TOMARIGI_OPEN_ON_FILE=<path>` (`open -n --env …` on the wrapped app) and `touch <path>` (docs/design/reports.md
"Going behind a full-screen app's window").

`ax` reads through the Accessibility API with the permission the app already holds, so it is how to find a window's
close button (its place differs by macOS version) and where the focus is, without `osascript`.

A key goes to the app in front, so `key` and `front` print it (`front=<bundle id> pid=<n>`) after they run; read it
to tell a key the app didn't take from a key that went to another app. `run` opens the app with `open -g`, so starting
it doesn't change the app in front.

Building it again signs it anew (an ad-hoc signature, known by its hash), and macOS then takes it for another app: the
list still shows it turned on, but its events are dropped (tccd logs `Failed to match existing code requirement`; seen
on the M2, 2026-12-20). Then turn it off and on again in the list, or remove it and run `trust` again. Its first run
puts it on the list, so build once before anyone turns it on.
The check machine needs a user logged in with a display, as any window does.

## report-keys-check.sh

Whether typing reaches a report brought from another Space by a press on its line in the floating window
(docs/design/reports.md "Typing in a report (#69)"). On the check machine only (`report-app-shot.sh`, "Where it runs"),
unlocked, with the shot build (`build`, `send-build`), and its dev server (`serve`) there,
floating mode and reports opening by themselves in the shot build's settings, and a TextEdit document in full screen:

```sh
sh tools/report-keys-check.sh start            # or start <binary>, to compare a build from before a change
sh tools/report-keys-check.sh find             # prints the line's place, e.g. 1430 500
sh tools/report-keys-check.sh type 1430 500 letters   # also kana, paste
sh tools/report-keys-check.sh quit
```

`type` presses the line on TextEdit's Space and again on the desktop, types after each, and prints what the field had
before and after, then the app log's window lines. It presses the line itself, not `TOMARIGI_OPEN_ON_FILE` (why: the design
doc). `paste` replaces what is on that Mac's clipboard. `SHOT_SUFFIX` and `SHOT_TARGET` are read as by
`report-app-shot.sh`.

## report-fullscreen-check.sh

Presses the real green button of a report window opened by a click and prints the windows on screen, front to back, after
each step (docs/design/reports.md "Full screen"). In full screen no other app's window is listed. On the check machine only
(`report-app-shot.sh`, "Where it runs"), unlocked, with the shot build wrapped and its dev server running (`build`,
`send-build`, `wrap`, `serve`). `start` writes the shot build's settings file. `SHOT_SUFFIX`, `SHOT_TARGET` and `SHOT_PORT`
are read as by `report-app-shot.sh`.

```sh
sh tools/report-fullscreen-check.sh start floating   # or normal
sh tools/report-fullscreen-check.sh green            # then leave, desktop, line, close, next, quit
```

## panel-drag-probe.swift


AppKit windows made the ways a report window can be made (an ordinary window; its class changed to an `NSPanel`
subclass as tauri-nspanel's `to_panel` does; `NonactivatingPanel` added after; the window server's activation;
`FullScreenAuxiliary`; a web view under a full-size title bar; what the app's press handling does at the press or at the
release), to tell which step stops a title bar drag (docs/design/reports.md "The report window", the first press). The
list is at the top of the file. Computer use acts only on windows of an app, so it is built into an app bundle:

```sh
mkdir -p /tmp/tomarigi-desktop/panel-probe.app/Contents/MacOS
swiftc -o /tmp/tomarigi-desktop/panel-probe.app/Contents/MacOS/panel-probe tools/panel-drag-probe.swift
# an Info.plist with CFBundleIdentifier net.mohtech.tomarigi-desktop.panel-probe and CFBundleExecutable panel-probe
open -W -n /tmp/tomarigi-desktop/panel-probe.app --stdout /tmp/tomarigi-desktop/panel-probe.log --args 120 12,13
```

`PROBE_ORIGIN=x,y` (screen points from the bottom left, passed with `open --env`) moves the windows, e.g. onto another
display. `PROBE_POLICY=accessory` runs it as the app runs in floating mode. `PROBE_ON_OTHER=orderout|orderback|lower|noaux`
does that to every window when another app's window is pressed or another app comes in front (`lower`: level -1, back
to 0 when the probe comes in front), to see what puts a window behind a full-screen app's window
(docs/design/reports.md "Going behind a full-screen app's window"). `kill -USR1 <pid>` brings every window back as a
press on the report's line does (the app activated, the level back, shown and made key); `PROBE_BACK=join|move` first
adds `CanJoinAllSpaces` or `MoveToActiveSpace` to a window not on the Space in view (taken off 500 ms later).
`PROBE_SPACE=restore` puts a lowered window back to level 0 and `orderBack` 500 ms after the Space in view changes,
when it is on the new Space. It prints each window's frame every second and each press and release, and quits after the seconds given. A drag is
the user's (or computer use's full-screen mouse): the press must come while another app is in front.

## report-window-shot.mjs

Shoots the mock's report window (docs/design/reports.md "dev:web and the mock") in each state, for a UI check: the
report alone, text selected with the box by it (docs/design/reports.md "The box by the selection": the comment field,
attach and confirm, and the Copy button beside the selected text), the same near the bottom with the box above it, Copy
pressed, a new comment being written in the box and then confirmed, that comment deleted, two comments and a note, the
close dialog, the AI no longer waiting, and attachments (one image on a comment; images, a PDF, a folder, a copy running
and a refusal; files dragged over the note; the AI no longer waiting with attachments, docs/design/reports.md
"Attachments (R14)"; narrow, these are shot scrolled to the side list). Reports are in dev runs only, so it needs a dev-flavoured build
(`NODE_ENV=development`) as `DIST`, and Playwright ("Playwright" above); no dev server or port.

```sh
NODE_ENV=development bunx vite build --outDir /tmp/tomarigi-desktop/dist-dev
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/report-shots \
  node tools/report-window-shot.mjs
```

Env: `STATES` (`sample,selected,selected-low,copied,editing,confirmed,all-deleted,draft,deleted,asking,withdrawn,copied-all,copied-all-back,send-failed,images,images-withdrawn,media,remote,remote-fetching,remote-failed,many,attachments-one,attachments,attachments-drop,attachments-withdrawn`; each is described at the top of the tool), `END=1` (scrolled to the end), `SIZES` (default `760x680,480x640`), `SHOT_LANG=en`,
`ENGINE=webkit`, `DPR`. The concierge's report lines are shot with `concierge-tab-shot.mjs` on the same build, with
`reports=<n>` in `QUERY`. R24's states are named in `STATES` only (not in the default list): `list-close`,
`list-close-hover`, `list-close-narrow`, `close-all`, `close-all-none`, `close-all-one`, `withdrawn-ask`
(docs/design/reports.md "Closing one report from its row, and every report from the window (R24)").

## report-fields-check.mjs

Check field editing, switching reports, clearing an answer and sending it alongside a selection and button. Use the development build from report-window-shot.mjs. Set OUT to an existing directory for wide and narrow screenshots.

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-fields-check.mjs
```

## report-row-close-check.mjs

Closing one report from its row and every report from the window (docs/design/reports.md R24) in the mock, in Chromium
and WebKit: each row's close button ends only its report and leaves the report shown, what is written in it and the
focus; a written row is shown and asked about (R8's dialog), a withdrawn one with something written gets its own
dialog; while a dialog is open the other rows and ⌘W / ⇧⌘W end nothing; three presses at one place end three rows;
⇧⌘W asks with the counts, Esc and Cancel keep all, Close all ends them; one report still asks; a report coming while
it asks stays; the narrow window's panel. It also checks typing at the original caret after canceling, editing a
comment with one click and keeping the two drafts separate when switching rows (#69). Same `DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-row-close-check.mjs
```

Prints one line per check; exits 1 when any fails.

## report-closable-check.mjs

What the report window says and offers when the session can already be closed (docs/design/close-requests.md, "Reports
from a session that can already be closed") in the mock, in Chromium and WebKit: each state (`mockReport=closable&mockClosable=<state>`,
`closed` for a session closed by hand, `none` for a report without the flag), something written and taken away, the
session starting on something else while the report is open, closing, a pane that doesn't close (`mockCloseFails=1`), the
next report after it, and narrow. `OUT=<folder>` also shoots each. Same `DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-closable-check.mjs
```

Prints one line per check; exits 1 when any fails.

## report-read-check.mjs

The read button at the end of every report (docs/design/reports.md R26) in the mock, in Chromium and WebKit: after
the report's last part and outside the article (⌘F doesn't find it); pressable with nothing written, and Enter on it
logs a sent result with `read: true`; the line under it with an R25 button's comment, the note or an attachment, gone
again when taken away; the press sends them with `read: true`; an older agent's 「よんだ」 (`mockReport=read-old`) is an
ordinary R25 button beside it; none in the withdrawn mocks; in the list of reports; narrow, between the report and the
comments, the line coming without moving them. Same `DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-read-check.mjs
```

Prints one line per check; exits 1 when any fails.

## report-secret-check.mjs

A report's secret fields (docs/design/reports.md "Secret fields (#85)") in the mock, in Chromium and WebKit side by side:
typing, pasting with line breaks and with a picture, Show, Enter, saving, rows switched with something entered and while it is being saved or sent, every way of sending with
one entered (the button, Enter in the note, the read button, the close request, the close dialog), the question before a
value is replaced, a save that fails, a file that moved since it was shown, a report withdrawn while it is being sent, a withdrawn report and its "Copy all", and
closing; that what a field draws is in no quote and not found by the search, and that what is entered is in neither the
result nor the console. The mock writes no file. Same `DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/secret-shots \
  node tools/report-secret-check.mjs
```

`ENGINES` (default `chromium,webkit`), `SHOT_LANG=en`; `OUT` (an existing directory) writes a shot of each state. Prints
one line per check; exits 1 when any fails.

## env-readers-check.ts

Whether the values a secret field writes are read back by `sh`, dash, zsh, dotenv, Bun and python-dotenv as the window
says (docs/design/reports.md "Quoting"): the values of `tests/fixtures/reports/secret-values.json` and 4,000 random ones,
written by the app's Rust code (an ignored test of `env_file.rs`), and the files of `env-files.json` after a save. Run it
after changing how a value is written or which readers are named, or for a new version of a reader. It installs dotenv and
python-dotenv into `WORK` (default a folder in your temporary folder; one others can write to is refused) and keeps them:

```sh
bun tools/env-readers-check.ts            # or: … <how many random values> <seed>
```

Exits 1 when a reader reads a value wrongly and the window wouldn't name it; one named needlessly is only printed.

## report-query-shot.mjs

The report window's mock for any query, in a headless browser (WebKit by default), so nothing appears on the screen:
for states `report-window-shot.mjs` has no name for, such as R22's (`mockReach`, `mockWent`, `mockPress`). One shot per
line of `SHOTS`, `<name> <WxH> <query>` (the query after `view=report&`), into `OUT` as `<lang>-<name>.png`. Same `DIST`
as `report-window-shot.mjs`; `SHOT_LANG`, `ENGINE`, `DPR`, `WAIT` (ms after the report shows, 800). Text widths can
differ a little from the app's own web view, so a final look at a layout is taken with `report-app-shot.sh`

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright SHOT_LANG=en \
  SHOTS='least-ended 420x360 mockList=sample,gallery,withdrawn&mockReach=ended' node tools/report-query-shot.mjs
```

## mock-shots.mjs

Whether a change that must not alter what is seen altered it: shoots one fixed list of the mock's screens (the
concierge's report and close request lines in the Garden and the Concierge tab, the settings' "Reports", the report
window) in Japanese and English in WebKit, and compares two runs pixel by pixel. The clock stands still, `Math.random`
gives one sequence and motion is off. Shoot the build from before twice first: a shot that differs between those two
tells nothing about the change.

```sh
NODE_ENV=development bunx vite build --outDir /tmp/tomarigi-desktop/dist-before   # and again after the change
export PLAYWRIGHT=/tmp/pw/node_modules/playwright
DIST=/tmp/tomarigi-desktop/dist-before node tools/mock-shots.mjs shoot /tmp/tomarigi-desktop/shots-before
DIST=/tmp/tomarigi-desktop/dist-after node tools/mock-shots.mjs shoot /tmp/tomarigi-desktop/shots-after
node tools/mock-shots.mjs compare /tmp/tomarigi-desktop/shots-before /tmp/tomarigi-desktop/shots-after
```

`ONLY=<part of a name>` shoots only the scenes whose name has it. rc 1 when a shot differs, couldn't be made, or is in
one of the two only, or when its page threw other errors (`page-errors.json`).

## report-lines-shots.sh

The concierge's report lines in every state a UI check looks at, through `concierge-tab-shot.mjs`: the Garden and the
Concierge tab, 5 reports without a provider and 1 with, at rest, in English, in WebKit and Chromium. Same `DIST` as
`report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/report-shots \
  sh tools/report-lines-shots.sh
```

Writes `<OUT>/<garden|tab>-<case>-<width>.png` and prints each path; each shot's output goes to `<OUT>/<name>.log`.

## report-marks-check.mjs

That a comment's text stays marked in the report window and that the mark and the comment lead to each other
(docs/design/reports.md R6), in Chromium and WebKit: the draft mock's marks, clicking a mark and a quote, and a new comment
on a selection across table cells; the box by a selection (it opens with the caret in it and off the selected text,
Copy beside the text and off the box, in sight by code wider than its block, Copy copying and through a field when the Clipboard API refuses, Esc and a press
outside, the box and Copy not moving as the comment is typed, Esc after a press on the box's padding); deleting a
comment and undoing it; wide with many comments, the note and Send to AI in view with nothing but the note's own
block between them (no comment card showing in the gap, read with `elementFromPoint`; no distance in pixels, as the
close request's line between them changes with the locale); and under 720px, Send to AI fixed at the bottom with the
side list's end scrolling out from under it. Same `DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-marks-check.mjs
```

Prints one line per check; exits 1 when any fails.

## report-cursor-check.mjs

Checks the mouse cursor over each part of the reports' UI (docs/design/reports.md R6): the hand on what is pressed, the
text cursor on the report and the fields to write in, not-allowed on "Send to AI" while it can't be pressed, the arrow
on the rest. Reads the computed `cursor` of the app's own parts in the mock (the window in each state, the concierge's
lines in the Garden and the Concierge tab), in Chromium and WebKit, and prints a table of expected and found. Same
`DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/report-cursor-table.md \
  node tools/report-cursor-check.mjs
```

`ENGINES` (default `chromium,webkit`). Exits 1 when any part differs. A part added to the window takes its cursor from
the rules at the top of `styles/report.css` when it is a button, a link or has their role; add a row here for it.

## report-media-drag-check.mjs

Checks dragging a media of the report onto a comment or the note (docs/design/reports.md "Dragging the report's media
(R15)") in the mock, in Chromium and WebKit, wide and narrow: an image's tab, an audio's tab and a video's tab onto the note,
a comment in the side list, its mark and the box by a selection; onto each kind of part of the report's text with no
comment, a new comment there with the quote and lines the agent gets, and an image's own line marked on the image;
nothing on a margin between parts or after Esc; taken out of the window, the drag going out to the OS (`[mock] drag out`,
issue #47), and one ended inside letting its copy go (`[mock] drag forget`); the outline only while over a target; the
edges scrolling, but not over the note in the narrow band; a press on an image or a player itself starting no drag, a
selection across an image and a click on a linked image doing what they did; in a withdrawn report, a drag that targets nothing in the window and
still goes out; with `noDragOut` in the mock's address (Linux), nothing going out and nothing in a withdrawn report.
Same `DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright SHOTS=/tmp/tomarigi-desktop/report-media-drag \
  node tools/report-media-drag-check.mjs
```

`ENGINES` (default `chromium,webkit`); `SHOTS` writes a shot while over each target and after each drop. Exits 1 when
any check fails.

## report-lightbox-check.mjs

Checks an image or a video of the report shown enlarged (docs/design/reports.md "Enlarging a media (R18)") in the mock
`mockReport=lightbox`, in Chromium and WebKit, at 960×720 and the window's least 420×360: the enlarge button on each
image and video and none on the audio or an alt text; a click on an image opening the view and on a linked image the
link; fitting, own size, moving it and back; Esc, the backdrop and the close button; the arrows stopping at the ends; a
comment being written kept with its caret; the view's holder as the drag out of the window needs it; a video going on
from where it was in one place. The mock's video is a tone with no picture, so `ffmpeg` (on the PATH) makes a short
H.264 MP4 for the video scenes. Same `DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright SHOTS=/tmp/tomarigi-desktop/report-lightbox \
  node tools/report-lightbox-check.mjs
```

`ENGINES` (default `chromium,webkit`); `SHOTS` writes a shot of the report, the view, own size, the view over the box
and the video. Exits 1 when any check fails.

## drag-icons.mjs

Makes `src-tauri/icons/drag/*.png`, the icons under the pointer while a report's video, audio or a media that isn't a
picture is dragged out of the window (docs/design/reports.md "Out of the window (issue #47)"). Run once when they
change, and look at the three PNGs:

```sh
PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/drag-icons.mjs
```

## hatobumi-icons.mjs

Makes every file of `src-tauri/icons/hatobumi/` from the shapes in it: the app's icon for the three platforms and the menu
bar's on macOS (docs/design/reports-app.md "The icon and the menu"). The dot of a waiting report isn't in them: the app draws
it. macOS only. Run when a shape or a colour changes, and look at the sheet, which has all sizes on a light and a dark ground:

```sh
SHEET=/tmp/tomarigi-desktop/hatobumi-icons.png PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/hatobumi-icons.mjs
```

`SVG=<file.svg>` also writes the large drawing as an SVG, for a web page.

## report-hint-measure.mjs

Measures the how-to line shown while a report has no comment, in every locale (WebKit by default), at 420 and 600 px
wide: the lines of each sentence, the narrow band's height and its share of the window (fails past 60 %), and text
running out sideways. Run it after changing `reportCommentsEmpty` or `reportCommentsMediaDrag`, and write the numbers
in docs/design/reports.md "Dragging the report's media (R15)". Same `DIST`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-hint-measure.mjs
```

`ENGINE` (default `webkit`), `WIDTHS` (default `420,600`), `HEIGHT` (default `720`), `MAX_SHARE` (default `0.6`, the
band's cap), `LOCALES` (default every folder in `public/_locales`). Exits 1 when a band passes `MAX_SHARE` or text runs
out sideways.

## report-media-samples.sh

Makes a sample of each audio and video kind a report can carry (docs/design/reports.md "Audio and video (R13)") with
ffmpeg, and a `report.md` that shows them all and two that can't be taken, to send to a dev run with the report skill
and see which ones the report window (WKWebView) plays. With `big`, also a video of about 185 MB whose `moov` is at the
end, for the seek check (the dev run's app log has a line for each range the window asked for):

```sh
sh tools/report-media-samples.sh /tmp/tomarigi-desktop/media-samples big
```

## report-large-png.py

Writes a PNG of about the given size in MB, to send in a report and see the window show a large image in place and
enlarged (docs/design/reports.md "A large image (R13)"). The size is written in large digits on it, so the enlarged
view at its own pixels has something to read:

```sh
python3 -I tools/report-large-png.py 120 /tmp/tomarigi-desktop/large-png/onetwenty.png
```

## report-media-play-check.mjs

Plays each sample of `report-media-samples.sh` (under 20 MB) as a blob in an `<audio>` or `<video>` and prints whether
it reads up to its length, as a Markdown table per engine. The report window's own engine is checked by sending the
samples to a dev run; this covers Chrome (pass the installed one as `CHROME`, since Playwright's Chromium lacks the
licensed codecs), and Playwright's WebKit for comparison:

```sh
SAMPLES=/tmp/tomarigi-desktop/media-samples CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-media-play-check.mjs
```

## report-csp-check.mjs

Checks that the report window loads images only from blob URLs (docs/design/reports.md "Images (R13)"): the
`img-src blob:` meta that `boot.tsx` adds for the report window is enforced although it is added by script. In the
mock's report window it puts an image with a blob URL, a data URL and a URL on the page's own origin, and prints which
loaded, in Chromium and WebKit. Same `DIST` as `report-window-shot.mjs`:

```sh
DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/report-csp-check.mjs
```

`ENGINES` (default `chromium,webkit`). Exits 1 when anything but the blob loads, or the blob doesn't.

## release-binary-check.sh

Checks that a release binary has the reports (docs/design/reports.md "In every build"): `tomarigi-report`,
`[reports]`, `reports_attach` and `reports_send` are in it. The release workflow runs it on the universal binary;
by hand, on a local release build:

```sh
(cd src-tauri && cargo build --release) && sh tools/release-binary-check.sh src-tauri/target/release/tomarigi-desktop
```

Exits 1 and names what is missing, 2 without a binary.

## webview-mem.sh

Records the memory of one process with a timestamp, one line per sample: footprint (KB), the "WebKit malloc" line of
`footprint` (the JS heap and DOM side of WebKit), and RSS (KB). Used to see whether the WebView grows (issue #8).

```sh
tools/webview-mem.sh <pid> [interval seconds = 60] [samples = 10] > /tmp/tomarigi-desktop/mem.txt
```

Finding the pid of the app's WebView (the WebKit WebContent process; it is a child of launchd, not of the app):

1. List the WebContent pids before launching:
   `ps -axo pid=,command= | grep "[c]om.apple.WebKit.WebContent" | awk '{print $1}' | sort > /tmp/tomarigi-desktop/wc-before.txt`
2. Launch the app, wait a few seconds, list them again into `wc-after.txt`
3. `comm -13 /tmp/tomarigi-desktop/wc-before.txt /tmp/tomarigi-desktop/wc-after.txt` is the new one. For `bun run dev`,
   `lsof -nP -iTCP:4842` shows the WebKit Networking process connected to vite; the WebContent process started in the same
   second is the app's

Use footprint rather than RSS to judge growth: RSS goes up and down as macOS compresses and swaps pages.

## heap-mock.mjs

Runs the mock screen with updates sped up, to see whether something piles up in the page (issue #8). Needs the dev
server at 4842 (`bun run dev:web` or `bun run dev`) and Playwright ("Playwright" above); for `BROWSER=webkit`, also run
`bunx playwright install webkit` in /tmp/pw.

```sh
# Chromium: JS heap snapshots at the start and the end, and the objects that grew between them
MINUTES=10 PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/heap-mock.mjs
# WebKit (what the app runs on): no heap snapshots, so it prints its web process pid; measure it with webview-mem.sh
BROWSER=webkit RESIZE=1 MINUTES=12 PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/heap-mock.mjs
```

Env: `QUERY` (the mock's query; default the Concierge tab with `cycle=0.5`), `TABS=1` (switch tabs every `TAB_SECONDS`),
`RESIZE=1` (flip the viewport between 260×350 and 260×378 every `RESIZE_MS`, as the Concierge tab's window fit does),
`OUT` (where the snapshots go; default /tmp/tomarigi-desktop/heap-mock).

## bubble-hit.mjs

Checks in a headless browser what a click on a speech bubble reaches (docs/design/fade-until-hovered.md "Fade until hovered"): the
concierge's bubble takes clicks over its whole box, its empty space included, so a bird drawn under it isn't pressed
through it and nothing jumps; a bird's own bubble lets clicks through. Runs the mock from a `vite build` output, with no
dev server or port, in the Garden (the concierge with a bird put under its bubble, and birds with bubbles,
`preset=asking`) and in the Concierge tab, each shown and at rest.

With Playwright and a build ("Playwright" above):

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/bubble-hit.mjs
```

Prints one `OK` / `NG` line per check with what `document.elementFromPoint` returned, the `[mock] focus` lines a click
logged (`?focusable=1`), or the Tauri calls a grab made (`plugin:window|start_dragging` moves the window). Exits 1 when
any check is NG.

## bubble-cover-shot.mjs

Shoots the Garden with a bird that has a bubble (`preset=asking`'s `mock/asking/text`) put under the concierge's bubble,
then again after the concierge is dragged a little, which brings it and its bubble in front of the other birds
(docs/design/layout.md "A bubble keeps off other bubbles' tails and the birds they point at", issue #43). Prints for
each shot how much of the bird's icon, name and tail the concierge's bubble covers, and each bubble's name top and where
its letters start (`--bubble-name-ink`). Needs a `vite build` output (`DIST`) and Playwright ("Playwright" above).

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/shots \
  node tools/bubble-cover-shot.mjs
```

Env: `NAME` (file name prefix, default `bubble-cover`), `UNDER`, `QUERY`. Writes `<OUT>/<NAME>-placed.png` and
`<OUT>/<NAME>-dragged.png`.

## readout-voice-shot.mjs

Shoots the settings' "Readout voice" in each state (system voice, the local server's form and saved card, the
VOICEVOX credit, the Japanese-only note, a server that isn't running, a computer without a speech engine), for a UI
check (docs/design/readout-voice.md "Readout voice (local TTS server)"). Each scene is driven through the screen. The page's calls to
Rust are answered with what real servers answered (`tests/fixtures/tts/`); no server has to run. Needs a `vite build`
output (`DIST`) and Playwright ("Playwright" above).

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/readout-shots \
  node tools/readout-voice-shot.mjs [scene ids...]
```

Env: `WIDTHS` (default `760,340,260`), `HEIGHT` (default 900). Writes `<OUT>/<scene>-<width>.png`.

## settings-file-shot.mjs

Shoots the settings' "Settings file" section (as it opens, with this launch's list, with the note that the MCP server was
removed) and the note the floating window shows when an edit of the settings file is taken, in Japanese and English, for
a UI check (docs/design/settings-file.md "Settings file"). The page's calls to Rust are answered as `settings_file.rs` answers them, and
the edit is sent to the page's own "settings-file-edited" listener, so it runs through the app's real checks. Needs a
`vite build` output (`DIST`) and Playwright ("Playwright" above).

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/settings-file-shots \
  node tools/settings-file-shot.mjs [scene ids...]
```

Env: `SIZES` (default `760x560,560x420`). Writes `<OUT>/<scene>-<width>x<height>.png`.

## tab-row-measure.mjs

Measures the mock's tab row in every locale at given window widths, from a `vite build` output (`DIST`) with Playwright
("Playwright" above): the row must stay one row down to the narrowest window, 260px (docs/design/concierge.md
"Concierge", docs/design/requests.md "Requests"). Prints per locale and width the row's width against the room, each
tab's width and height, and NG for a tab broken onto two lines or a row out of the window; ends with `all fit` or the
count of NG (exit 1).

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright node tools/tab-row-measure.mjs
```

Env: `WIDTHS` (default `260,340`), `LOCALES` (comma list of `public/_locales` names, default all), `ENGINE`, `CSS`
(style added to the page, to try a change), `EXTRA_ICON_TAB=1` (adds a copy of the Concierge tab's picture as one more
tab, to try a new picture tab before it is built).

## Settings window

`settings-window-shot.mjs` shoots every section of the settings window (`?mock=1&view=settings&section=<id>`) at its
default and smallest size (760x560 and 560x420) in English and Japanese, for a UI check, plus a folder label being edited
(`-editing`) and the icon sets after one press (`-pressed`). In "Reports" it also checks R27's lines to paste (one
block per agent folder with the line for the page's language and the file it goes into, Codex's Copy copies its lines
and its label comes back after 3 s; `reports-paste-*`) and exits 1 when one
of these fails. `settings-file-shot.mjs` shoots
its "Settings file" section and the floating window's note. Both need a
`vite build` output (`DIST`) and Playwright ("Playwright" above); no dev server or port.

```sh
DIST=/tmp/tomarigi-desktop/dist PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/settings-shots \
  bun tools/settings-window-shot.mjs [section ids...]
```

Run it with `bun`: it imports the page's `.ts` files (the paste texts and lines), which `node` can't load.

`settings-open-check.mjs` checks that the floating window's ⚙ and Cmd+, (Ctrl+, off macOS), and Cmd+, in the settings
window, ask the app to open the settings window (`open_settings`); it exits 1 when one doesn't.

## waiting-state-probe.ts

Shows what a real Claude Code or Codex session looks like while it waits on a report: its terminal title, its process
tree and Claude Code's session status, printed whenever they change (docs/design/close-requests.md "Checked before
designing such a report"). Run it again when a new version of an agent may have changed one of them. The sessions run in
panes of a private tmux server, and the debug report command writes into a folder given here, so no report reaches a
running Tomarigi. They are real sessions of your account: keep the prompt small.

```sh
bun scripts/build-report-send.ts --dev
bun tools/waiting-state-probe.ts app /tmp/tomarigi-desktop/probe/reports     # keep running: stands in for the app
bun tools/waiting-state-probe.ts start probe /tmp/tomarigi-desktop/probe/reports "$PWD" claude --model haiku --strict-mcp-config --setting-sources project --allowedTools Bash -- '<run send in the background, then end the turn>'
bun tools/waiting-state-probe.ts watch probe                                 # keep running: prints the states
tmux -L probe kill-server                                                    # ends every session of the probe
```

## report-trigger-measure.ts

Counts how often an agent sends a report with the `tomarigi-report` skill instead of writing its reply in the
conversation (R16). Each run gets a made-up project (`report-trigger/fixture.ts`: issues, logs, screenshots), an
instruction file (`report-trigger/instructions.md`, as `CLAUDE.md` or `AGENTS.md`), about 100 made-up skills and the
skill under test, whose `send` is replaced by a stub that only records it ran, so nothing reaches a running Tomarigi
(`report-trigger/stub-send.ts`; in Codex's sandbox it answers `sandboxed` as the real command does, which
`tests/reports-send.test.ts` holds it to).
Claude Code runs with `--setting-sources project` (your own skills, CLAUDE.md, plugins and hooks are left out), gets the
skills from a folder outside the project through `--add-dir` (inside it, the agent finds `SKILL.md` by listing files,
which a user's skills never show), and may only read files and run the stub; Codex runs with `HOME` and `CODEX_HOME` in the run's folder (`auth.json` is linked)
and the `workspace-write` sandbox. Write the numbers in docs/design/reports.md "Sending when it should (R16)":

```sh
bun tools/report-trigger-measure.ts --agent claude --skill skills/tomarigi-report --out /tmp/tomarigi-desktop/rtm/claude
```

`--scenes` (ids from `fixture.ts`, default all), `--runs` (default `S=8,C=4`: runs per scene that should send, and per
scene that should stay in the conversation), `--parallel` (default 3), `--model` (default `opus` for Claude Code,
Codex's own default for Codex), `--paste ja|en` (adds the settings' text to paste into the instruction file,
`src/lib/report-paste-text.ts`, at the end of the instruction file, as a user would; R19 in docs/design/reports.md), `--paste-hook ja|en` (Codex only: gives the same text through R27's SessionStart hook in the run's `config.toml`, printing it with `cat` from the skill's folder, the hook marked reviewed for the run). Per run it keeps `out.jsonl`, the stub's `send.log` and, for Claude Code, `debug.log`
(which says when the skill listing is over budget). "sent" counts a run that ran the stub or tried to (a Codex command
refused by the sandbox counts); "skill" counts a run that invoked the skill (Claude Code) or read its `SKILL.md`
(Codex); "escalated" (Codex) counts a run whose call to `send` asked to run outside the sandbox
(`require_escalated`, read from the session's rollout). Inside Codex's sandbox (`CODEX_SANDBOX` set) the stub does
what the real command does: it hands the report over when the sandbox lets it write the temp folder (`handed-over` in
`send.log`), else answers `sandboxed`; "delivered" counts a run where it ran outside a sandbox or was handed over, and "reran" (Codex) one that got `sandboxed` and then ran it outside. `codex exec` runs with approval `never`,
where escalation can't be asked for (a `-c approval_policy=…` doesn't change it); `--codex-approve-for-me` runs it with
`--approve-for-me` instead (on-request, each request reviewed automatically), standing in for a user who approves.
