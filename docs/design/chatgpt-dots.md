# ChatGPT dots

The user runs a dot (ChatGPT's always-on agent) with local access from the ChatGPT desktop app and wants the dot itself as a bird, not the Codex threads or subagents it starts (the user: 「chatgptのdotsをろーかるでうごかしてるが、それもとれる？」, then 「ほしいのは、さぶえーじぇんととかではなく、dotsじしんなんだよ」). Reading only when messages went each way was too little (「んー、それだとじょうほうがすくないな」), so the state is guessed from the order of the messages on the user's assumption (「かりにdotが作業前に必ずいちどへんしんするとかていすると、2回目以降、こちらがめっせーじをおくっていないばあい、をつかまえる、ってのはどうや」). The state mapping below was Claude's proposal, which the user accepted (「うん」).

The user then asked whether the dot itself should write its state into a folder for Tomarigi, since nothing makes it follow such an instruction exactly (「ちなみにdotだけtomarigiに直接情報を送らせる（というより指定ディレクトリに情報を書かせる）の方がいいかもしれんなどう思う？問題はちゃんと正確に従うほしょうがないってことよな」). Claude proposed keeping the log reading underneath and preferring what the dot writes; the user had it tried (「dotにしじするけいしきでためそうか」) and found it working (「なんかいかやってるがたぶんいけてる」). That is "The dot's status file" below.

Facts (checked on this machine on 2026-12-17 with the ChatGPT desktop app whose Codex framework is 159.0.8154.108):
- A dot's conversation and state live on OpenAI's servers. OpenAI has no API for dots. Nothing on this Mac holds the messages: the dot room id is found in no file of the app's data folder (`~/Library/Application Support/Codex`), its caches or `~/.codex/sqlite`, except a Sentry scope file. The app's window exposes no accessibility content (only the menu bar), and setting `AXManualAccessibility` / `AXEnhancedUserInterface` is refused (-25205 / -25208)
- The app's log, `~/Library/Logs/com.openai.codex/<yyyy>/<mm>/<dd>/codex-desktop-<…>-<pid>-<…>.log` (several files per launch), has a line `event=orbit.messaging.stage` for each step of the dot chat, with `roomId=<32 hex>`, `roomKind=dot`, `stage=…` and `outcome=…`, and no message text (`replyTextCharacters=undefined`; a send has `inputTextCharacters=<n>`)
  - The user sent: `stage=client.send outcome=started`
  - The user's own message came back about 0.8 s later: `stage=client.pubsub_received outcome=success`, same `clientRequestId` as the send
  - A message from the dot: `stage=client.pubsub_received outcome=unmatched`
  - `client.round_trip` / `client.first_response` `outcome=timeout` come 5 minutes after a send and say nothing about the dot
  - The dot's working status is subscribed to (`chatgpt_pubsub_topic_subscribed … topicId=calpico-dot-header-working-status`), but its values are not logged
- A log of about an hour and a half of use: 21 sends, each answered by a dot message 3 to 7 s later (19 of them within 3 to 5 s); 10 dot messages came with no send since the dot's previous message (two of them in a row twice, about two minutes apart once; and once two dot messages in the same second right after a send). Every line was written while the app's window was visible; whether lines are written while the window is closed or hidden was not checked
- A dot message can come without a `pubsub_received` line (seen later the same day; the user: 「dotがはんのうできてない」, with a screenshot of the dot's second message after 「つづけて」 while the bird still showed working). The app had reconnected the room's live topic (`chatgpt_pubsub_topic_subscribed … topicId=calpico-room-live:<roomId> recovered=false`, twice: about 5 minutes before the message, and again 20 seconds before it), and the message came with a `room_fetch outcome=started` while the window was not in front (`rendererWindowFocused=false`). Each dot message over the live connection that day came with a `room_fetch` in the same second; a reconnect came with one in the same second once. Fetches with the window not in front also came with no message: when the app's whole live connection closed or opened (`chatgpt_pubsub_transport_closed` / `_opened`, twice each, the open about 9 s after the close, sometimes two 2 ms apart) and once while the page was not shown (`documentVisible=false`). With the rule below, that day's log up to then counts three fetches as dot messages, the one above among them; only that one was checked against the app's screen
- The app logs one line per message it hands to its notifications, in the main process's file, whether its window is in front or not: `[desktop-notifications] forward show kind=agent-message notificationId=orbit-message-["<uuid>","user-<…>","<roomId>","<messageId>"]` (no spaces inside the array), with the same `messageId` as the message's `outcome=unmatched` line when there is one. Over the log of a whole day of use there were such lines with no `messageId` twice, none for the user's own sends, one for every `unmatched` line and for every refetch counted as a dot message, and more: three messages within a minute that came with the window in front and no `unmatched` line, and two that came within 1 and 10 seconds of the live connection closing or opening, whose refetches the 10-second transport rule drops. A `show notification` line with the same id follows when the app actually shows one (only some of them). So this line is the most complete record of the dot's messages; whether it also comes for rooms that are not dots wasn't seen (the log had one room)

## Requirements

- While the ChatGPT desktop app runs on the Mac, each dot the user talks to through it is one bird. It is a session of its own, not a chick of anything, and no Codex thread or subagent stands for it
- The state rests on the user's assumption that a dot always answers once before it starts working (「かりにdotが作業前に必ずいちどへんしんするとかていすると」). The user accepted building on it (「うん」); that the assumption holds for every dot was not checked. What the user sees:
  - After the user sends the dot a message, the bird is working
  - The dot's first answer to it keeps the bird working (read as "I'll start")
  - When the dot sends something more without the user having written since its previous message, the user is told as when any session finishes: the bird is done, with the done event, Recent activity row, chirp and readout. This happens for each such message, so a progress report also notifies (accepted with the proposal)
  - When the dot has gone quiet after its first answer, or never answered a send, for a while, the bird shows needs reply: the dot most likely only answered, or something failed, and either way it is the user's turn (Claude's proposal, accepted with the rest)
  - Done turns to dozing as for any session
- Known wrong cases, accepted with the assumption (a dot that writes its status file avoids the first and the third (a one-answer turn, a dot writing on its own) when it writes its end line, "The dot's status file" below; a progress report notifies with the file too): a dot that answers once and is done shows needs reply after the quiet time, not done; a dot that reports progress notifies before it has finished; a dot that writes on its own (a scheduled run) notifies as done. Messages the user sends the dot elsewhere (phone, web, Slack) may not appear in this Mac's log, and then the dot's answer to them notifies as done
- When the dot writes its state into its status file, the bird follows that instead of these guesses ("The dot's status file" below)
- Clicking the bird brings the ChatGPT app to the front
- Without the status file, the bird has no speech bubble, no summary request, no "?" check and no anger mark (no text to judge). The concierge sees its state like any session's
- Nothing is sent anywhere and nothing is written for this: the app's log (and the dot's status file) is only read. No ChatGPT login, private API, screen capture or accessibility is used (Claude's decision, explained to the user)
- When the ChatGPT app is not running, no dot bird is shown. A bird already shown goes away as an ended session's does. After the app restarts, a dot shows again from its next line in the new launch's log
- Starting Tomarigi (or reading log lines written before it started) makes no done event, chirp, readout or Recent activity row for messages from before; the bird just starts in the state they give
- When two dots are shown they can be told apart, as for any two sessions with the same name ("Display names")
- When the log has no dot lines (no dot, another app version that writes them differently, Windows or Linux), nothing is shown and nothing breaks
- Not checked: whether the app writes these lines while its window is closed. A dot message was logged once while the page was not visible (`documentVisible=false`, 2026-12-17). The user didn't want a dedicated check (「それひつよう？」), so it is checked from the logs of ordinary use; if lines stop while the window is closed, the bird is wrong then, and the user is told
- Checked by table tests over log lines shaped like the real ones (room ids made up): each state above, two dots in one log, the user's echo ignored, the timeout lines ignored, a dot message before any send, a send never answered, two dot messages in the same second right after a send (first keeps working, second is done), a log written across files of one launch, lines from before Tomarigi started making no event, a notice line alone counting as a dot message, a notice and its message's own line counting once, a notice right after the live connection reopened counting, a refetch next to a notice counting once, a notice for a room with no dot line giving nothing; and on this Mac by the parent: send to a dot in the ChatGPT app and watch the bird go working, stay working on the first reply, go done on the next message, and go needs reply after a reply with no follow-up

## Basic design

- A new agent adapter, "ChatGPT dots", in the same shape as the others ("Agents"): list sessions → read each into the shared `TailInfo` → liveness → the pid used for jumping. State, events and every surface after it stay agent-agnostic. The 10-minute needs-reply rule is the one exception that needs a time-based state; if it can't be expressed through `TailInfo` and `deriveState`, the detailed design says where it lives
- The quiet time before needs reply is 10 minutes, after the dot's first answer to a send or after a send it never answered (Claude's proposal, accepted; not measured: that day's log has no work longer than about 2 minutes)
- From the log lines: a user send is `stage=client.send outcome=started`; a dot message is `stage=client.pubsub_received outcome=unmatched`, or a notification line (`forward show kind=agent-message`, its room and `messageId` from the `notificationId` array; counted only for a room that has a `roomKind=dot` line in the launch's log, and once per `messageId` with the `unmatched` line; added after the user's report 「はんのうしてない」, Claude's decision), or a `room_fetch outcome=started` with `rendererWindowFocused=false` and `documentVisible=true` that has no send, dot message, reconnect or earlier such fetch of the same room within 2 seconds and no close or open of the whole live connection from 10 seconds before to 2 seconds after (a dot message the live connection didn't deliver; Claude's decision after the user's report above). The echo of the user's own message (`outcome=success`) and every other stage are not messages. Lines are applied 2 seconds late so the lines around a fetch are known. Known wrong case: the window not in front and something else making the app fetch the room (a message the user sent from another device) counts as a dot message
- A session is one `roomId` with `roomKind=dot`. Its lines are gathered across every log file of the running launch, in the day folders from the day before that launch started through today (a launch writes several files, they stay in the folder of the day it started, and a chat can run past midnight). Changed from "the current and the previous day's folders" in the detailed design, approved by the parent: an app running for three days would otherwise be read from no file
- Liveness: the session is alive while the ChatGPT app's main process runs, found by its bundle id `com.openai.codex` (not by the program path `/Applications/ChatGPT.app/Contents/MacOS/ChatGPT`: the bundle id finds it wherever the app is installed, never a helper process, and not the older ChatGPT app `com.openai.chat`; changed in the detailed design, approved by the parent); the jump pid is that process. Only rooms with a line in the running launch's log files are shown (a launch's files carry its pid in their names)
- Display name: "ChatGPT dot" (the log carries no dot name); two at once are told apart the way "Display names" tells same-named sessions apart
- macOS only: the log path is known only there. On Windows and Linux the adapter reads nothing until the ChatGPT app's log there is checked on a real machine (Claude's decision)
- Read-only and incremental: the log files belong to the ChatGPT app, which also decides how long they stay. Tomarigi writes nothing for this adapter and keeps only per-file offsets and per-room state in memory
- The format is not a public spec, like every agent's transcript. Lines that don't match are skipped, never guessed from

## Detailed design

May be changed (Claude's own decisions).

Facts behind it, beyond the ones above (the same log, read on 2026-12-17): the app's main process has the bundle id `com.openai.codex` (`/Applications/ChatGPT.app/Contents/Info.plist`) and the program name `ChatGPT`. A launch writes files named `codex-desktop-<uuid>-<pid>-t<n>-i<n>-<hhmmss>-<n>.log`; the dot lines were all in the file whose `<pid>` is the main process's, the other files carry the pids of the app's helper processes. Every line starts with its time in UTC (`2026-12-17T04:17:24.382Z`). Each `outcome=unmatched` line has a `messageId`, and none came twice. 749 dot lines, one `roomId`.

Reading the lines (`src/lib/chatgpt-dots.ts`, pure, no I/O):
- `parseDotLine(line)`: a line counts only when it starts with an ISO time and has `event=orbit.messaging.stage`, `roomKind=dot` and `roomId=<32 hex>`. It is a send when it also has `stage=client.send` and `outcome=started`, a dot message when it has `stage=client.pubsub_received` and `outcome=unmatched` (with its `messageId` when that isn't `undefined`), a notice when it has ` forward show `, `kind=agent-message` and `notificationId=orbit-message-<JSON array>` whose third item is a room id and fourth a message id (that line has no `event` or `roomKind`; `DotLaunch.feed` keeps the ids of rooms that had any `roomKind=dot` line, `dotRoomOfLine`, and turns a notice into a dot message with its `messageId` only for those; a refetch of the room within 2 s of a notice is part of it), a refetch when it has `stage=client.room_fetch`, `outcome=started`, `rendererWindowFocused=false` and `documentVisible=true`, a resubscribe when it is a `chatgpt_pubsub_topic_subscribed` line whose `topicId` is `calpico-room-live:<32 hex>` (that line has no `event` or `roomKind`), and a transport (room `""`, every room) when it is a `chatgpt_pubsub_transport_closed` / `_opened` line. `messageLines(lines)` keeps sends and dot messages, and a refetch as a dot message only when `refetchIsPartOfOther` is false: no send, dot message or resubscribe of its room within `DOT_REFETCH_PAIR_MS` (2 s) either side, no refetch of its room in the 2 s before it (a burst counts once), and no transport from `DOT_TRANSPORT_MS` (10 s) before to 2 s after. `DotLaunch.feed(chunks, now)` holds lines newer than `now − 2 s` (and those within 2 s before the first of them) in `pending` and applies them in a later poll, so a refetch and the live message written right after it but read in the next poll are judged together; it keeps the applied lines of the last 10 s in `recent` as context, so a transport read in an earlier poll still counts. Every other line, and a line whose time doesn't parse, gives nothing. Fields are read as `key=value` tokens split on spaces, so their order doesn't matter
- `DotRoom`: one per room of one launch. `phase`: `idle` (no send since the dot's last message, also before any send), `sent` (the user sent, the dot hasn't answered), `answered` (the dot answered the send once). `events`: the room's `TailEvent`s, the last 50 kept (Recent activity needs only recent ones). `seenMessageIds`: ids of the dot messages taken, so a message delivered twice counts once (not seen in the log; the guard costs nothing)
- `applyDotLine(room, line)`, in time order:
  - send → event `user` (no text), `phase = sent`
  - dot message while `sent` → event `tool_result` (no text), `phase = answered`: the first answer keeps the bird working
  - dot message while `idle` or `answered` → event `assistant_text` with `textUnknown: true` (no text), `phase = idle`: done, for each such message, so a dot message before any send is done too
- `dotTail(room, readFrom)` builds the room's `TailInfo` (the shape `tailFromEvents` makes, filled by hand):
  - `kind` from the room's last event, of all its events; `lastEventAt` that event's time (only sends and dot messages move it: the fetch, timeout and echo lines never do)
  - `events`: only those at or after `readFrom`, the time this Tomarigi started (a module constant taken when `src/lib/chatgpt-dots.ts` loads). Events derived from earlier lines (`started`, `done`) are never made, so there is no done event, chirp, readout or Recent activity row for them, while `kind` and `lastEventAt` still give the state those lines left
  - `turnEnded: true` when the last event is the dot's `assistant_text`, so the bird is done at once instead of working for 6 seconds after the message
  - `waitsWhenQuietMs: 10 * 60_000` while `phase` is `sent` or `answered` (absent while `idle`)
  - `name: "ChatGPT dot"`, `cwd` absent

The 10 minutes (`src/lib/bird-state.ts`):
- New `TailInfo` field `waitsWhenQuietMs?: number`: the session waits on the user once nothing was written for this long. Set only by the dots adapter
- `deriveState`: right after the `closed` check, `if (!isChick && tail.waitsWhenQuietMs !== undefined && sinceMs >= tail.waitsWhenQuietMs) return "waiting"`. `sinceMs` is already `now - lastEventAt` (`buildViews` in `src/lib/sessions.ts`), so this is the time since the send or since the dot's first answer, recomputed on every poll like dozing. Until then the `user` / `tool_result` tail is working through the existing cases
- It stays needs reply until the next send or dot message. No `waiting` event is made for it (no chirp, no readout, no Recent activity row): the requirements ask for the bird to show needs reply, and a dot that only answered (the common case: 13 of the 21 sends in that hour and a half had one answer only) would otherwise chirp 10 minutes after every short exchange (Claude's own decision). `replyWaitOf` finds no wait (no question tool, no card), so `waitingOn` and `question` are absent and the concierge sees a session in needs reply with nothing more
- `docs/design/agents.md` says needs reply comes only from a recorded wait; the line is extended there to name this exception

No text, so no bubble, summary, "?" check or anger mark:
- New `TailEvent` field `textUnknown?: true`: the log says a message came but not what it says
- `deriveSessionEvents` (`src/lib/session-events.ts`): an `assistant_text` with `textUnknown` isn't a filler reply (`isFillerReply(undefined)` is true today and would drop its done). That is the only change there; it gets the same done as any session's, with no `assistantText`
- `spokenReplyOf` stops at it (no text; changed from skipping it, "Status file: detailed design"), so the view has no `reply`: no speech bubble, no turn verdict ("?" check), no summary request. The done readout is the fallback that names the session (`speakDoneEvent` without `assistantText`). The anger mark reads the user's text, which a send doesn't have

Reading the log (the adapter `chatgptDots` in `src/lib/agents.ts`, kind `chatgpt-dot`, label `ChatGPT dots`, home `Library/Logs/com.openai.codex`): a watched folder like the others, so it is a default only where that folder exists, and can be removed in Settings like any:
- `prepare`: one new Rust command `app_processes(bundleId: "com.openai.codex")` → `{ processes: { pid, startedAt }[], reliable }` from `NSRunningApplication runningApplicationsWithBundleIdentifier:` (an exact match: the helpers are `com.openai.codex.helper`) and each pid's start from sysinfo. Off macOS it returns none (reliable), so nothing is read there
- `list`: the day folders `<yyyy>/<mm>/<dd>` from the day before the oldest running launch started through today (local dates; whether the app names the folder by local or UTC date wasn't checked, the extra day covers both). Files are taken when their name matches the pattern above and its `<pid>` is a running launch's, so lines of earlier launches are never read
- Each file is read from the offset reached last time to its size (`NativeFile.slice`), only up to the last newline (the rest is read next time), offsets in bytes as in `parseJsonl`. A file smaller than its offset was replaced: that launch's offsets and rooms are dropped and read again from the start (the rooms' new events are all older than `readFrom`, so this makes no events). A poll reads at most 8 MB of a file (1.6 MB after 1.5 hours today), so the first read of a long-running launch is spread over a few polls instead of going over IPC in one piece; later polls read only what was appended. Per poll the new lines of all the launch's files are parsed, sorted by time and applied, so lines spread over several files of one launch are one history
- Rooms are kept per launch pid; a room is shown from the newest launch that has it. A launch that is no longer running has its offsets and rooms dropped
- Each room becomes a found entry: id `<rootId>/chatgpt-dot/<roomId>`, `slug` `chatgpt-dot` (one row in the icon set settings for all dots, named "ChatGPT dot"), `file` a `NativeFile` named by the room (as OpenCode's), `live: true`, `pid` the launch's pid. Rooms already shown that no running launch has (the app quit) are pushed with `live: false`, or `undefined` when `app_processes` failed, so they leave through `settleLiveness` after two loads like an ended session's bird. After a restart the same room id continues from the new launch's lines
- Not read on Windows or Linux, and nothing breaks where the folder or the dot lines are missing: no room, no entry

Display name (`baseNames` in `src/lib/sessions.ts`): a new `TailInfo` field `name?: string` comes before the cwd's base name. Two dots both named "ChatGPT dot" are told apart by "Display names" as Codex threads are: a number, in start order (they have no start, so by id; the numbers stay the same from one scan to the next)

Jumping (`src/lib/terminal-focus.ts`): a `chatgpt-dot` root gives a new target `{ kind: "app", pid, bundleId }` from `jumpPidOf`, and a new Rust command `focus_app(pid, bundleId)` brings it forward through LaunchServices (`sb::open_app`, as WezTerm's app is brought forward) and returns `app`; it does nothing and returns `none` when the pid's bundle id isn't exactly `bundleId` (a helper, a pid reused after the app quit, or not running). The bird, the Perch row, Recent activity and the concierge's advice all go through `focusSession`, so all of them bring the app forward

Tests (table tests calling the same functions as the app; lines shaped like the real ones, room ids and message ids made up):
- `tests/chatgpt-dots.test.ts`, over `parseDotLine`, `applyDotLine`, `dotTail`, then `deriveState` and `deriveSessionEvents` on the result at a given `now`:
  - send → working; first answer → working, no event; next dot message with no send → done, one done event, no `reply`; another → a second done event; send after done → working
  - first answer then 10 minutes quiet → needs reply (9:59 still working); a send never answered → working, then needs reply after 10 minutes; no `waiting` event either way
  - two dots in one log (interleaved lines) → two rooms with their own states
  - the user's echo (`pubsub_received outcome=success`) and the `round_trip` / `first_response` timeout lines, `history_fetch`, `room_fetch` other than a lone refetch → no event and no change of `lastEventAt`
  - a lone refetch with the window not in front after the first answer → done; a refetch paired with a live message, with a reconnect, around a close or open of the whole connection (also when read in an earlier poll), with the page not shown, made with the window in front, of another room, or the second of a burst → nothing; a refetch held across polls until the line after it is known, and applied when nothing comes
  - a dot message before any send → done
  - two dot messages in the same second right after a send → working kept by the first, done by the second
  - a launch's lines split over two files, read in two polls with a partial last line → the same history as read in one piece
  - lines from before `readFrom` → state as they give, no events; lines after it → events
  - lines of another app version (no `roomKind`, another `stage` name) and malformed lines → nothing
- `tests/chatgpt-dots.test.ts` also: the file name → pid, the day folders from a launch's start (across a month and a year), byte offsets, the last 50 events kept. Over a real log excerpt with made-up ids (`tests/fixtures/chatgpt-dot-lines.txt`): one send, its echo, two dot messages in the same second
- `tests/chatgpt-dots-adapter.test.ts`, the adapter over an in-memory log folder: only the app's own files are read (a helper's file with dot lines is not), the entry's pid is the main process from `app_processes`, a click targets that pid with the bundle id, and a shown dot whose app quit is pushed with `live: false`
- Rust (`src-tauri/src/focus/mod.rs`): `is_bundle` brings forward only `com.openai.codex` itself (not `com.openai.codex.helper`, not `com.openai.chat`, not an unknown pid); `app_processes` returns none for a bundle id that isn't running

| Requirement / basic design | Where |
|---|---|
| Each dot the user talks to is one bird, a session of its own, no Codex thread or subagent for it | One found entry per `roomId` with `roomKind=dot` (`chatgptDots.list`); no chicks; Codex threads are untouched |
| Send → working | `applyDotLine`: `user` event; `deriveState` keeps `user` working |
| The first answer keeps it working | `applyDotLine`: `tool_result` event while `sent`; `deriveState` keeps `tool_result` working; no event from it |
| A dot message with no send since its previous one → done, event, Recent activity, chirp, readout, each time | `applyDotLine`: `assistant_text` with `textUnknown`; `turnEnded`; `deriveSessionEvents` makes the done (not a filler); the readout is the fallback |
| Quiet for 10 minutes after the first answer or an unanswered send → needs reply | `waitsWhenQuietMs` set by `dotTail` while `sent` / `answered`; `deriveState`'s new check; no `waiting` event (Claude's decision above) |
| Done turns to dozing | `deriveState`'s `assistant_text` case, unchanged |
| Known wrong cases accepted | Follow from the rules above; nothing extra |
| Click brings the ChatGPT app to the front | Target `{ kind: "app", pid, bundleId }`, Rust `focus_app` (only the app itself, never a helper) |
| No speech bubble, summary request, "?" check, anger mark; the concierge sees its state | No text: no `reply` (`spokenReplyOf`), no `assistantText`, no user text; state reaches the concierge as any view's |
| Only the log is read; no login, private API, screen capture or accessibility; nothing written or sent | `NativeFile` reads and `app_processes` (running apps' list) only |
| App not running → no bird; a shown bird goes as an ended session's; after a restart from the new launch's next line | Only running launches' files; tracked rooms pushed with `live: false` → `settleLiveness`; rooms per launch pid |
| No event, chirp, readout or Recent activity for lines from before Tomarigi started | `dotTail` drops events before `readFrom`; `kind` / `lastEventAt` still from them |
| Two dots told apart | `TailInfo.name` → same base name → "Display names" numbering |
| No dot lines, another version, Windows or Linux → nothing shown, nothing breaks | `parseDotLine` skips; `app_processes` returns none off macOS; no folder → no root |
| Lines written while the window is closed or hidden | Checked by the parent on this Mac; not in code |
| Table tests listed in the requirements | `tests/chatgpt-dots.test.ts` above |
| Adapter shape: list → `TailInfo` → liveness → jump pid; the 10 minutes is the one time-based exception | `chatgptDots` in `src/lib/agents.ts`; `waitsWhenQuietMs` in `TailInfo` + `deriveState` |
| 10 minutes after the first answer or an unanswered send | `waitsWhenQuietMs = 10 * 60_000` |
| Send = `client.send started`; dot message = `pubsub_received unmatched` or a lone `room_fetch started` with the window not in front; others aren't messages | `parseDotLine`, `messageLines`, `DotLaunch.feed`'s 2 s hold |
| A session is one `roomId`; lines gathered across a launch's files and day folders | Day folders from the day before the launch started through today; all the launch's files merged by time |
| Liveness: the app's main process; jump pid that process; rooms only from the running launch's files | `app_processes` by bundle id; file name's pid |
| Display name "ChatGPT dot" | `TailInfo.name` |
| macOS only | `app_processes` returns none elsewhere |
| Read-only, incremental, only offsets and room state in memory | Offsets per file, `DotRoom` per launch and room, last 50 events |
| Lines that don't match are skipped | `parseDotLine` returns nothing |

## The dot's status file

Facts (measured on a Mac with the ChatGPT desktop app whose Codex framework is 159.0.8154.108, over 9 exchanges with one dot):
- A dot with local access runs shell commands on the Mac through the ChatGPT app's `codex exec-server` (its child processes, working folder the home folder), so it can write a file in the home folder
- With a text in the dot's instructions asking it to append one JSON line to `~/.tomarigi/dots/status.jsonl` with a one-line `python3 -c` command (which creates the folder and takes the time from the system clock): `working` and what it is about to do, before anything else, on every message it gets; `done` and a summary of the result, or `waiting` and what it waits for, as its last step right before it answers; and not to mention this in its answers. Each line is `{"at": "<local ISO time with offset, seconds>", "state": "working" | "done" | "waiting", "text": "<30 characters or fewer>"}`
- Against the app's log, all 9 exchanges matched: each of the 7 sends got `working` 14 to 21 s later, and the dot's first answer 0 to 3 s after that; every dot message that ended a turn had `done` or `waiting` written 0 to 5 s before it (once in the same second); two dot messages that came with no send (the dot asking for a check) had `waiting` before them and no `working`; two short answers of one message each had `working` and `done` 1 to 2 s apart, which the log rules alone would have kept working (no second message). Not seen in that conversation: a dot that forgets to write (seen later, below), a progress message in the middle of a turn, a dot working for longer than 10 minutes, a `done` followed by two messages
- Not checked: whether the app logs a dot's messages while its window is closed (as for the log rules). If it doesn't, a status line written then finds no dot and is dropped (below)
- Later (one dot, one conversation of about two hours), the dot wrote `working` for each of the 11 messages it got but `done` / `waiting` for only one of them; at the end it asked the user a question without writing `waiting`. With the rule that the dot's messages under `working` notify nothing, the bird stayed working for its last three messages and would have until 60 minutes passed (the user: 「はんのうしてない」, with a screenshot of the dot's question beside the bird's "working" bubble). So the dot forgetting its end line is the common case, and from then on a dot message that no `done` / `waiting` was written for is judged by the log rules even under `working` (Claude's decision; requirements below)

### Status file: requirements

- A user who wants a more exact bird pastes a text Tomarigi gives into the dot's instructions; the dot then writes its state into its status file. Nothing else is set up. A user who doesn't paste it keeps the log-only bird described above, unchanged
- Where the text is offered: the settings window, with a copy button, on macOS only (the only place dots are read). The screen's words around it say what the user does and what changes, not the design's words. The README's ChatGPT dots paragraph says that the text exists and where it is, in both languages
- The text itself is read by the dot: one text per UI language, Japanese when the UI language is Japanese and English otherwise (as the Reports text, docs/design/reports.md R19); the Japanese text asks for the descriptions in Japanese, the English one in English. It carries the exact command, which creates the folder and takes the time from the system clock
- What the user sees while the dot follows the text:

  | The dot wrote | The bird | Told to the user |
  |---|---|---|
  | `working` | working | nothing new when the bird was already working (the user's send started the turn); when the dot started on its own (the bird was done, dozing or needs reply), the started row in Recent activity that any session gets when it starts working. A second `working` in the same turn tells nothing |
  | `done` | done, then dozing as any session | the done event, Recent activity row, chirp and readout as any session's, with the dot's text as the reply |
  | `waiting` | needs reply, until the next send or line | the needs-reply event, chirp and readout as any session that waits on the user, with the dot's text as what it waits for. The needs reply of the log rules (10 minutes) and of a forgotten `done` (60 minutes, below) tell nothing; only `waiting` notifies |

- `done` and `waiting` always count, with or without a `working` before them. Lines from the log and the file are taken in the order of their times, whichever poll reads them
- A send still turns the bird working at once (the dot writes `working` only 14 to 21 s later)
- Under `working`, the dot's messages that no `done` / `waiting` was written for are judged by the log rules: its first answer to a send keeps the bird working, and each later one is done and notifies. A progress message therefore notifies, as without the file; a dot that forgets its end line still notifies when it answers or asks (Claude's decision after the facts above; it replaces "messages under `working` notify nothing")
- The dot's messages that a `done` or `waiting` was written for don't notify a second time: the first dot message within 60 seconds after the line's time, and each further dot message within 3 seconds of the one before it. A dot message later than that, with no new status line, is judged by the log rules
- Accepted wrong cases (Claude's decision; the facts measured 0 to 5 s between a `done` and its message): a dot message of the dot's own within 60 s after a `done` is taken as that `done`'s and doesn't notify; a final message later than 60 s after its `done` notifies a second time; a `done` for the previous turn written after the user sent again shows done for the 14 to 21 s until the dot writes `working`
- When the dot wrote nothing at all after a send, the turn is judged by the log rules, as without the file
- When the dot wrote `working` and then sends nothing more and forgets `done` / `waiting`, the bird stays working until 60 minutes pass with nothing new (no send, dot message or status line; each of them starts the 60 minutes again), then shows needs reply without notifying (Claude's decision: the 10 minutes of the log rules would cut off real long work the dot said it is doing; how long a dot works wasn't measured). Under `working` the 10 minutes don't apply. A dot message that the log rules take as done ends the `working`
- The dot's `done` / `waiting` text is shown as it is (no summary request: it is already 30 characters or fewer) where a session's reply shows: the speech bubble, Recent activity, the readout. It gets no "?" check (the dot says `waiting` itself) and reaches the concierge as any session's reply does (so it goes to the AI provider the user chose for the concierge, as any session's words do). The `working` text is not shown (no surface shows a working session's text; Claude's decision) and never goes where the user's own words are read (the request text, the anger mark)
- Lines dated before the running ChatGPT launch started are not applied. Lines dated before Tomarigi started give the state only, with no event, chirp, readout or Recent activity row (as for the log)
- A line's time is its `at` with the offset it carries, compared as an instant with the log's UTC times and with this Mac's clock. A line that doesn't parse, an unknown state word, a line dated more than one minute after this Mac's time when it is read, or a missing file changes nothing. The file is never read whole: at most the last 256 KB on the first read, then only what was appended. A file that was replaced or cut shorter is read again the same way, and no line already applied is applied twice
- Nothing is sent anywhere beyond the concierge as above, and Tomarigi doesn't write, create or change the file or its folder (the dot owns them). The file is read only on macOS, while the ChatGPT dots folder is watched and the ChatGPT app runs
- One status file for all dots (the dot can't tell which dot it is). With one dot room in the running launch's log, every line is that dot's. With more than one, a line belongs to the room with the latest send or dot message before it; a user talking to two dots at once can see a state on the wrong bird (accepted; the user runs one dot; Claude's decision). A status line that finds no room is held until one appears, at most one minute after its time, and then dropped
- Pass/fail:
  - Table tests over log lines and status lines shaped like the facts above (made-up ids and texts), one per sentence above: send then `working` → no started row beyond the send's; bare `working` while done → one started row, also after a turn the log rules ended; first answer under `working` → working, no event; a progress message under `working` with no `done` / `waiting` before it → done and its event, and the `working` ended; the day's case (send, first answer, `working`, three messages, no end line) → done at the first of the three; `done` then its message, then messages 2 s and 4 s after that → one done event; a message 2 minutes after `done` → a second done by the log rules; `done` and its message in the same second → one done event; `done` and a send in the same second → done, then working; the same lines read in one poll and split over two polls → the same result; `working` then `waiting` → needs reply and its event; `done` then 10 quiet minutes → dozing, not needs reply; a short one-message turn (`working`, `done`, message) → done; nothing written after a send → log rules for the whole turn; `working` then nothing → working at 59:59, needs reply at 60:00 with no event, and a dot message at 61:00 → done; bare `working` then nothing → needs reply at 60:00; a first answer at 50 minutes starts the 60 minutes again; `waiting` with no send → needs reply and its event; lines from before the launch and from before Tomarigi started; a malformed line, an unknown state, a future-dated line → nothing; two dots get their lines by the latest send or message; a status line before any room is given to a room appearing within a minute and dropped after; a replaced or shrunk file applies no line twice
  - On this Mac, by the parent, with the dot following the pasted text: at least 9 of 10 exchanges pass, an exchange passing when all of these hold: the bird goes working on the send, stays working through the first answer, turns done or needs reply with the dot's text when the dot finishes, and notifies once

### Status file: basic design

- The status file is `~/.tomarigi/dots/status.jsonl`, the same for every build of Tomarigi (the dot writes one place). Only the line format above is read
- Read in the same adapter and poll as the log: incrementally from the last offset, only up to the last newline; the first read starts at most 256 KB before the end and drops the partial first line; a file smaller than its offset is read again in the same way, skipping lines at or before the last applied status line (same `at`, state and text)
- Status lines and the log's sends and dot messages are applied to the room in time order, as instants (`at` with its offset; the log's UTC milliseconds). Status lines are held as the log's lines are (`DotLaunch.feed`'s 2 s), so a line read in a later poll still takes its place in time. Within the same whole second the order is: `done` / `waiting`, send, `working`, dot message
- The room keeps, besides the log rules' phase (`idle` / `sent` / `answered`), the turn's status (`none` / `working`), and the mark (when the last `done` / `waiting` was, and when a dot message last used it). The rules, for one room, checked from the top:

  | Line | Condition | Bird | Room after |
  |---|---|---|---|
  | any line | turn `working` and 60 minutes since `lastEventAt` before this line | needs reply, no event (applied first, then the line below) | turn `none`, phase `answered`; `lastEventAt` not moved |
  | send | any | working (log rules) | phase `sent`, turn `none`, mark cleared |
  | `working` | turn already `working` | unchanged | unchanged |
  | `working` | otherwise | working; the started row when the phase was `idle` | turn `working` |
  | `done` / `waiting` | any | done / needs reply, with its event and text | phase `idle`, turn `none`, mark set at the line's time |
  | dot message | mark within 60 s before it and not used yet, or last used by a dot message up to 3 s before it | unchanged | mark used at this message's time |
  | dot message | otherwise | log rules (also under `working`) | log rules; turn `none` when they make it done |

  Every row except the first moves the room's quiet timer (`lastEventAt`), including the rows that change nothing else. `waitsWhenQuietMs`, in this order: 60 minutes while the turn is `working` (whatever the phase); absent while the phase is `idle`; 10 minutes otherwise (the log rules). The 60 minutes shows through `waitsWhenQuietMs` between lines; the first row makes the room's own state agree when the next line comes. The basic design above says the 10 minutes is the one time-based state; the 60 minutes is the same mechanism with another length
- Each bird and told column maps to the `TailEvent`s that make them through the existing `deriveState` / `deriveSessionEvents`. Where the existing kinds can't give it (a started row from a status line, a needs-reply event carrying the dot's text instead of a tool's input, the dot's text shown without a summary request or "?" check), the detailed design adds the smallest field, as `textUnknown` was added for the log, and writes the mapping as a table: row → event kind, text field, events made. The parent checks that table before it is built
- Attribution: rooms of the running launch; one room → all lines; several → the room with the latest send or dot message before the line; none yet → held until a room appears, up to one minute after the line's time
- The paste text lives with the other texts to paste (as `src/lib/report-paste-text.ts` for Reports), one function for ja / en, so the screen and any check use the same text. The settings window shows it in a section chosen in the detailed design (macOS only), and `settings-window.md` gets it in its list
- The README's ChatGPT dots paragraph gets the sentence on the paste text in both languages; `docs/design/agents.md` names the 60 minutes beside the 10

| Requirement | Where |
|---|---|
| Paste text offered in settings, macOS only, README says so | Paste-text function; settings section; README |
| Text in ja / en, exact command | Paste-text function |
| The table of what the dot wrote → bird and what is told | Rules table; row → `TailEvent` mapping (detailed design, checked by the parent) |
| `done` / `waiting` always count; lines in time order whichever poll reads them | Rules table, `done` / `waiting` row; time order with the 2 s hold and the same-second order |
| Send turns working at once | Send row (log rules) |
| Under `working`, a message with no end line is judged by the log rules | Dot message row "otherwise" (also under `working`) |
| The messages a `done` / `waiting` was written for don't notify again; the accepted wrong cases | Mark: 60 s from the line's time, then a chain of 3 s; same-second order |
| Nothing written after a send → log rules | Turn `none` → dot message row "otherwise" |
| Forgotten `done` → working, needs reply after 60 quiet minutes, then log rules | `waitsWhenQuietMs` 60 minutes; the 60-minute row |
| Texts shown as they are, no "?" check, no summary request, `working` text not shown, never as the user's words | Row → `TailEvent` mapping and its fields (detailed design) |
| Lines before the launch → not applied; before start → state only | Filter on the launch's start; `readFrom` |
| Bad lines, future lines, missing file → nothing; never read whole; no line twice | Parser; 256 KB first read; offsets; skip after a reset |
| Tomarigi doesn't write the file; macOS only, while watched and the app runs | Read in the dots adapter only |
| One file for all dots; attribution; held lines | Attribution rule |
| Tests and the on-Mac check | Detailed design's test list; the parent |

Detailed design: written by the implementer under this section, checked by the parent against the requirements and the basic design before it is built.

### Status file: detailed design

May be changed (Claude's own decisions).

Checked in the code before writing this (the existing paths the new events go through):
- `deriveState` (`src/lib/bird-state.ts`) is waiting for a tail whose last event is a `tool_use` of a question tool (`isWaitingTool`), working for `user` / `tool_result`, done / dozing for `assistant_text`, and done at once when `turnEnded`
- `deriveSessionEvents` (`src/lib/session-events.ts`) makes `started` for every `user` event (its text, or the snippet, as the row's text), `waiting` for a question tool's `tool_use`, and `done` for an `assistant_text` not followed by a `tool_use` / `tool_result`, with the event's text as `assistantText`. A `tool_result` makes nothing
- `tailWaitOf` takes a question tool's question from its text with `extractQuestion` (the `"question": "…"` field); that becomes the view's `question`, which is the speech bubble of a waiting bird and its Recent activity row (`bubbleText`, `lineByWaitingSession` in `src/perch/App.tsx`)
- `spokenReplyOf` (`src/lib/turn-verdict.ts`) gives the view's `reply` for a done / dozing bird; it skips filler replies and walks back past `machine` user events. `requestJudgements` (`src/perch/use-turn-judgements.ts`) asks for the turn verdict ("?" check, the bubble's summary, the anger verdict) for a view with a `reply` unless the view already has a `summary`; `bubbleText` shows `summary` for done / dozing; `withTurnVerdict` keeps a `summary` the view already has
- `speakDoneEvent` (`src/lib/voice.ts`) asks the AI provider to summarize `assistantText` before reading it. A `waiting` readout is the name and the snippet (the user's prompt), for every agent
- The anger mark and the Requests tab read only events that are a person's message (`isPersonMessage`: a `user` event with text, not `machine`); the Requests tab asks only when there are such messages (`turnAsk`)

#### What each status line becomes

| Rules row | `TailEvent` pushed | Text | Events made by `deriveSessionEvents` | Bird |
|---|---|---|---|---|
| 60 minutes passed under `working` | none | — | none | needs reply through `waitsWhenQuietMs` (10 minutes once the turn is `none`, already passed) |
| send | `user` (as today) | none | `started` (as today) | working |
| `working`, turn already `working` | none | — | none | unchanged |
| `working`, phase `idle` | `user` with `machine: true` | none (the `working` text is dropped when parsed) | one `started` with no text of its own (the row shows the snippet, which dots don't have, so only the name) | working |
| `working`, phase `sent` / `answered` | none (the send already made the started row) | — | none | working (the `user` / `tool_result` tail) |
| `done` | `assistant_text` with `textAsIs: true` | the dot's text in `text` | `done`, carrying `assistantText` = the text and `replyAsIs: true` | done at once (`turnEnded`), then dozing |
| `waiting` | `tool_use` with `toolName: "tomarigi_dot_waiting"` | `text: JSON.stringify({ question: <the dot's text> })` | `waiting` | needs reply until the next event |
| dot message taken by the mark | none | — | none | unchanged |
| dot message otherwise (also under `working`) | as today (`tool_result` while `sent`, else `assistant_text` with `textUnknown`, which also sets turn `none`) | none | as today | as today |

Every row but the first sets the room's new `lastAt` to the line's time; `dotTail` takes `lastEventAt` from `lastAt` instead of from the last event, because the rows that push nothing still move the quiet timer. `kind` and `toolName` come from the room's last event of all (not only the events after `readFrom`), so a `waiting` from before Tomarigi started still shows needs reply; its question is then not shown (no event, state only).

Fields added (the smallest set):
- `TailEvent.textAsIs?: true` (`assistant_text` only): the text is the agent's own short summary of its turn, shown and read as it is
- `SessionEvent.replyAsIs?: true` (done only): copied from `textAsIs` by `deriveSessionEvents`. `speakDoneEvent` then reads the name and `assistantText` (through `sanitizeSummaryForSpeech`) without asking the AI provider, also when no provider is set up
- `buildViews` (`src/lib/sessions.ts`): when the spoken reply has `textAsIs`, the view gets `summary` = its text. So the bubble and the Recent activity row show the dot's text, `requestJudgements` asks nothing (no summary request, no "?" check, no anger verdict), and the concierge gets `reply` as for any session (`last_reply_tail`)
- `WAITING_TOOLS` gets `tomarigi_dot_waiting` (`DOT_WAITING_TOOL` in `src/lib/chatgpt-dots.ts`). A waiting dot then has `waitingOn: "question"` and `question` = the dot's text for the concierge, the bubble and the Recent activity row. Its readout is as any waiting session's (the name; dots have no snippet)
- `spokenReplyOf`: an `assistant_text` with `textUnknown`, or with `textAsIs` and an empty note, stops the walk (returns no reply) instead of being skipped as a filler; `deriveSessionEvents` makes the done of such an empty note as of any dot turn end (the readout then names the session). Without this, a dot message judged by the log rules after a `done` would show the older `done`'s text as its bubble (the `machine` user of a bare `working` doesn't stop the walk either). The log-only bird is unchanged by it: it had no reply with text to find
- `deriveSessionEvents`: an `assistant_text` with `textUnknown` or `textAsIs` makes its done whatever event comes next (found while building it: a `waiting` after a done, with no send between, is a `tool_use` next, which dropped the earlier done as if it were progress text). A dot's events are only sends, its messages and its status, so nothing after such a message is more work in the same turn

`working` never reaches the user's words: the line's text is not kept, and its event is `machine` with no text, so the anger mark, the Requests tab and the snippet don't read it.

#### Reading the file

`src/lib/chatgpt-dots.ts` (pure):
- `parseDotStatusLine(raw, now)`: one JSON object with `at` a string matching `YYYY-MM-DDTHH:MM:SS(.fff)?` followed by `Z` or `±HH:MM`, `state` one of `working` / `done` / `waiting`, and for `done` / `waiting` a string `text` (trimmed; cut to 200 characters as a guard, the dot is asked for 30). Anything else, or `at` more than 60 s after `now`, gives nothing. Gives a `DotLine` of the new kind `status` with `state` and `text` (none for `working`) and `roomId: ""`
- `DotStatusReader`: `offset` and the last line handed out. `range(size)` says what to read: on the first read and after the file got smaller than `offset`, from `max(0, size − 256 KB)`, dropping the partial first line when it doesn't start at 0; otherwise from `offset`; at most 8 MB per poll as for the log. `take(text, range, now)` keeps whole lines only and sets `offset` to the end of the range less the bytes after its last newline (counted from the end, so a read that starts inside a multibyte character, decoded with replacement characters, doesn't move it past the next line), and after a restart from the end skips the lines up to and including one equal to the last line handed out (same `at`, state and text), or, when none is equal, those whose `at` is at or before its `at`
- `DotLaunch.feed(chunks, now, status, caughtUp)`: status lines from the launch's start on (`at >= startedAt`; all when the start is unknown) join `pending` with the log's lines. While `caughtUp` is false (a log file of the launch still has bytes this poll didn't read, the first read of a long log), status lines later than the newest log line read so far stay in `pending`, so a status line is never applied before the log lines older than it
- Order: by time; within a whole second that holds a status line of the batch, by rank `done` / `waiting` (0), send (1), `working` (2), dot message (3), then by time (the requirements' same-second order). Seconds without a status line keep the log's millisecond order, so the log-only bird is unchanged
- Attribution, when a status line is applied: the launch's one room; with several, the room whose last send or dot message (`DotRoom.lastMessageAt`) is the latest at or before the line; with none, the line goes to `orphans`. When a log line creates a room, the orphans dated within 60 s before it are applied to it first, in order. Orphans older than 60 s before `now − 2 s` are dropped
- `DotRoom` gets `turn: "none" | "working"`, `lastAt`, `lastMessageAt`, and `mark?: { at: number; usedAt?: number }`. `applyDotLine` runs the rules table of the basic design from the top. The mark takes a dot message when `usedAt` is unset and `0 <= message.at − mark.at <= 60 s`, or `0 <= message.at − usedAt <= 3 s`
- `dotTail`: `waitsWhenQuietMs` 60 minutes (`DOT_WORKING_QUIET_MS`) while `turn` is `working`; absent while `phase` is `idle`; else 10 minutes

`src/lib/agents.ts`: `chatgptDots.list` reads the status file once per poll, before the launches: `NativeFileHandle("~/.tomarigi/dots/status.jsonl").getFile()` (Rust's `fs_stat` / `fs_read` expand `~`); a missing file or a read error gives no lines. Its lines go to every running launch's `feed`. Reading happens only inside this adapter, so only on macOS (where `app_processes` finds the app), while the ChatGPT dots folder is watched and the app runs. Nothing writes the file or its folder.

#### The paste text and the screen

`src/lib/dot-status-paste-text.ts`, `dotStatusPasteText(lang)`: Japanese for `ja…`, English otherwise (as `src/lib/report-paste-text.ts`). The command is one constant used in both texts. The texts:

Japanese:

````
## Tomarigi に状態を知らせる

この Mac では Tomarigi というアプリが、あなたの状態を鳥の姿で表示しています。状態が正しく出るように、次のとおりファイルに 1 行ずつ書き足してください。

- メッセージを受け取ったら、ほかの何よりも先に、状態 `working` と、これからすることを書く
- 返事を送る直前の最後の手順で、作業を終えたなら状態 `done` と結果の要約を、ユーザーの返事や確認を待つなら状態 `waiting` と待っていることを書く
- 説明は日本語で 30 文字以内にし、半角の `'` を入れない（コマンドが壊れるため）
- 書くときは次のコマンドだけを使い、`STATE` と `TEXT` を置き換える。フォルダはコマンドが作り、時刻はコマンドがこの Mac の時計から取るので、自分で書かない

```
python3 -c 'import datetime,json,os,sys;p=os.path.expanduser("~/.tomarigi/dots/status.jsonl");os.makedirs(os.path.dirname(p),exist_ok=True);open(p,"a",encoding="utf-8").write(json.dumps({"at":datetime.datetime.now().astimezone().isoformat(timespec="seconds"),"state":sys.argv[1],"text":sys.argv[2]},ensure_ascii=False)+"\n")' STATE 'TEXT'
```

- このファイルに書いていることは、返事の中で触れない
````

English:

````
## Tell Tomarigi your state

On this Mac, an app called Tomarigi shows your state as a bird. So that it shows the right state, append one line to a file as follows.

- When you get a message, before anything else, write the state `working` and what you are about to do
- As your last step right before you send your answer, write the state `done` and a summary of the result if you finished, or the state `waiting` and what you are waiting for if you need the user's reply or a check
- Keep the description to 30 characters or fewer, in English, with no apostrophe (`'`), which breaks the command: write "I will", not "I'll"
- Write only with this command, replacing `STATE` and `TEXT`. The command creates the folder and takes the time from this Mac's clock, so don't write them yourself

```
<the same command>
```

- Don't mention this file in your answers
````

The screen: the "Watched folders" section (`folders`), a card below the folder list, shown only on macOS (`hostPlatform(navigator) === "mac"`), since that is where the ChatGPT dots folder is. It is the section where the ChatGPT app's folder is listed, so a user looking at what is watched finds it (no section of its own: one card). The card uses `CodeBlock` with a copy button as the Reports card does. Words (keys in `scripts/locales/root.mjs`, every locale; ja / en here):

| Key | ja | en |
|---|---|---|
| `dotStatusHeading` | ChatGPT の dot の状態をもっと正確に出す | Show a ChatGPT dot's state more accurately |
| `dotStatusAbout` | 下の文を dot の指示に貼ると、鳥が dot の状態に合わせて変わります。dot が、作業中・完了・返事待ちのどれかを、この Mac の ~/.tomarigi/dots/ にあるファイルに書くようになるためです。完了と返事待ちのときは、dot が書いた一言が吹き出しに出ます。貼らなくても、鳥はこれまでどおり出ます。 | Paste the text below into your dot's instructions, and the bird will follow the dot's state more accurately. The dot will then write whether it is working, done or waiting for you to a file in ~/.tomarigi/dots/ on this Mac. When it is done or waiting, the bird's speech bubble shows the dot's own short note. Without the text, the bird shows as before. |
| `dotStatusCopy` | 指示に貼る文をコピー | Copy the text for the instructions |
| `dotStatusPrivacy` | 吹き出しに出る一言は、コンシェルジュを使っているときは、ほかのセッションの返事と同じように、設定した AI に送られます。 | When you use the concierge, the dot's short note is sent to the AI you set up, as other sessions' replies are. |

These words go through user-reviewer with the screen shots before the parent is told the screen is done.

Docs: `docs/design/settings-window.md` lists the card under Watched folders; the README's ChatGPT dots paragraph (both languages) gets: you can make the bird more exact by pasting a text into the dot's instructions, found in Settings → Watched folders.

#### Tests

`tests/chatgpt-dots-status.test.ts`, table tests over `DotLaunch.feed` with made-up room ids, message ids and texts, then `dotTail` → `deriveState` and `deriveSessionEvents` at a given `now` (and `spokenReplyOf` / the view's summary where the text matters):

| Requirements' pass/fail item | Test |
|---|---|
| send then `working` → no started row beyond the send's | one `started` |
| bare `working` while done → one started row, also after a turn the log rules ended | after `done` and after a log-rules done: one more `started`, bird working; a second `working` → still one |
| first answer under `working` → working, no event | send, `working`, a dot message → working, only the send's `started` |
| a progress message under `working` with no end line → done, `working` ended | send, `working`, two dot messages → done, `started` and `done`, no 60-minute wait; dozing an hour later |
| the day's case (send, first answer, `working`, three messages, no end line) | done at the first of the three; three `done` |
| `done` then its message, then messages 2 s and 4 s after → one done event | one `done`, `reply.text` = the dot's text, view summary = the text |
| a message 2 minutes after `done` → a second done by the log rules | two `done`, the second with no reply text (and not the older text: the `spokenReplyOf` change) |
| `done` and its message in the same second | one `done` |
| `done` and a send in the same second → done, then working | `done` event, then `started`, bird working |
| one poll vs two polls | the same rooms, events and state for each case above split at every line |
| `working` then `waiting` → needs reply and its event | `waiting` event, view `question` = the text, `waitingOn: "question"` |
| `done` then 10 quiet minutes → dozing, not needs reply | dozing at 10 min (and at `DOZE_MS`) |
| short one-message turn (`working`, `done`, message) → done | one `done` |
| nothing written after a send → log rules | send, answer, quiet 10 min → needs reply; send, answer, message → done |
| `working` then nothing → working at 59:59, needs reply at 60:00 with no event, a dot message at 61:00 → done | as stated |
| bare `working` then nothing → needs reply at 60:00 | as stated |
| a first answer at 50 minutes starts the 60 minutes again | working at 1:49:59, needs reply at 1:50:00 |
| `waiting` with no send → needs reply and its event | as stated |
| lines from before the launch / before Tomarigi started | before the launch: nothing; before `readFrom`: state only, no event |
| malformed line, unknown state, future-dated line → nothing | each, also a line with no offset in `at` |
| two dots get their lines by the latest send or message | interleaved sends to two rooms |
| a status line before any room → given to a room appearing within a minute, dropped after | both |
| replaced or shrunk file applies no line twice | `DotStatusReader` over a file cut shorter, and replaced with the same tail plus new lines |
| first read takes at most the last 256 KB, partial first line dropped | `DotStatusReader.range` |
| a status line is not applied before older log lines still unread | `caughtUp: false` holds it |
| texts shown as they are, no summary request or "?" check | the view has `summary`; `speakDoneEvent` with `replyAsIs` reads the text without a provider (`tests/voice*.test.ts`) |
| `working` text never reaches the user's words | the `user` event is `machine` and has no text |

Also: `tests/dot-status-paste-text.test.ts`: ja for `ja`, en for `en` and other languages; both texts hold the same command, which, run with `python3` in a temporary home folder (`HOME` set to it), appends one line that `parseDotStatusLine` reads back with the given state and text. The adapter test (`tests/chatgpt-dots-adapter.test.ts`) gets: the status file's lines reach the room through `list`, a missing file changes nothing, and through the whole scan (`scanSessions`, so `buildViews`) a `done` with its message gives a done view whose `reply` and `summary` are the dot's note and a done event with `replyAsIs` (the scan test is in the same file, under the same mock of the Tauri core: a second test file mocking it apart reached this file's adapter state). `tests/chatgpt-dots-status.test.ts` also: the app's log replaced after status lines were applied, read again in one poll and in two, gives the same bird and the same event keys, none twice (`DotLaunch.reset` puts the status lines fed to the launch, the newest 1000, back in `pending`). The real `~/.tomarigi/dots/status.jsonl` is never read or written by tests.

#### Differences from the requirements and basic design

- Same-second order: applied only within a second that holds a status line, so the log-only bird keeps its millisecond order (a dot message and a send in the same second, without a status line, stay in their order)
- A `waiting` or `done` from before Tomarigi started shows its state but not its text (no event before `readFrom`, as the requirements say; the text lives on the event)
- The status file is read in the adapter but not through `found` entries: it is one file for all dots, so no entry stands for it
