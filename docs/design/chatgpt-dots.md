# ChatGPT dots

The user runs a dot (ChatGPT's always-on agent) with local access from the ChatGPT desktop app and wants the dot itself as a bird, not the Codex threads or subagents it starts (the user: 「chatgptのdotsをろーかるでうごかしてるが、それもとれる？」, then 「ほしいのは、さぶえーじぇんととかではなく、dotsじしんなんだよ」). Reading only when messages went each way was too little (「んー、それだとじょうほうがすくないな」), so the state is guessed from the order of the messages on the user's assumption (「かりにdotが作業前に必ずいちどへんしんするとかていすると、2回目以降、こちらがめっせーじをおくっていないばあい、をつかまえる、ってのはどうや」). The state mapping below was Claude's proposal, which the user accepted (「うん」).

Facts (checked on this machine on 2026-12-17 with the ChatGPT desktop app whose Codex framework is 159.0.8154.108):
- A dot's conversation and state live on OpenAI's servers. OpenAI has no API for dots. Nothing on this Mac holds the messages: the dot room id is found in no file of the app's data folder (`~/Library/Application Support/Codex`), its caches or `~/.codex/sqlite`, except a Sentry scope file. The app's window exposes no accessibility content (only the menu bar), and setting `AXManualAccessibility` / `AXEnhancedUserInterface` is refused (-25205 / -25208)
- The app's log, `~/Library/Logs/com.openai.codex/<yyyy>/<mm>/<dd>/codex-desktop-<…>-<pid>-<…>.log` (several files per launch), has a line `event=orbit.messaging.stage` for each step of the dot chat, with `roomId=<32 hex>`, `roomKind=dot`, `stage=…` and `outcome=…`, and no message text (`replyTextCharacters=undefined`; a send has `inputTextCharacters=<n>`)
  - The user sent: `stage=client.send outcome=started`
  - The user's own message came back about 0.8 s later: `stage=client.pubsub_received outcome=success`, same `clientRequestId` as the send
  - A message from the dot: `stage=client.pubsub_received outcome=unmatched`
  - `client.round_trip` / `client.first_response` `outcome=timeout` come 5 minutes after a send and say nothing about the dot
  - The dot's working status is subscribed to (`chatgpt_pubsub_topic_subscribed … topicId=calpico-dot-header-working-status`), but its values are not logged
- Today's log, 13:17 to 14:43 JST: 20 sends, each answered by a dot message within 3 to 5 s; 11 dot messages came with no send since the dot's previous message (two of them in a row twice, e.g. 14:01:18 and 14:03:07; and once two dot messages in the same second right after a send, 14:18:05). Every line was written while the app's window was visible; whether lines are written while the window is closed or hidden was not checked
- A dot message can come without a `pubsub_received` line (seen at 15:20 JST the same day; the user: 「dotがはんのうできてない」, with a screenshot of the dot's second message after 「つづけて」 while the bird still showed working). The app had reconnected the room's live topic (`chatgpt_pubsub_topic_subscribed … topicId=calpico-room-live:<roomId> recovered=false`, 15:14:39 and 15:19:42), and the message came with a `room_fetch outcome=started` at 15:20:02 while the window was not in front (`rendererWindowFocused=false`). Each dot message over the live connection that day came with a `room_fetch` in the same second; a reconnect came with one in the same second once (15:08:28). Fetches with the window not in front also came with no message: when the app's whole live connection closed or opened (`chatgpt_pubsub_transport_closed` / `_opened`, 13:48:49, 13:48:58, 14:22:28, 14:22:37, sometimes two 2 ms apart) and once while the page was not shown (`documentVisible=false`, 14:24:43). With the rule below, that day's log up to 15:31 counts three fetches as dot messages, 14:52:51, 15:20:02 and 15:30:45; only 15:20:02 was checked against the app's screen

## Requirements

- While the ChatGPT desktop app runs on the Mac, each dot the user talks to through it is one bird. It is a session of its own, not a chick of anything, and no Codex thread or subagent stands for it
- The state rests on the user's assumption that a dot always answers once before it starts working (「かりにdotが作業前に必ずいちどへんしんするとかていすると」). The user accepted building on it (「うん」); that the assumption holds for every dot was not checked. What the user sees:
  - After the user sends the dot a message, the bird is working
  - The dot's first answer to it keeps the bird working (read as "I'll start")
  - When the dot sends something more without the user having written since its previous message, the user is told as when any session finishes: the bird is done, with the done event, Recent activity row, chirp and readout. This happens for each such message, so a progress report also notifies (accepted with the proposal)
  - When the dot has gone quiet after its first answer, or never answered a send, for a while, the bird shows needs reply: the dot most likely only answered, or something failed, and either way it is the user's turn (Claude's proposal, accepted with the rest)
  - Done turns to dozing as for any session
- Known wrong cases, accepted with the assumption: a dot that answers once and is done shows needs reply after the quiet time, not done; a dot that reports progress notifies before it has finished; a dot that writes on its own (a scheduled run) notifies as done. Messages the user sends the dot elsewhere (phone, web, Slack) may not appear in this Mac's log, and then the dot's answer to them notifies as done
- Clicking the bird brings the ChatGPT app to the front
- The bird has no speech bubble, no summary request, no "?" check and no anger mark (no text to judge). The concierge sees its state like any session's
- Nothing is sent anywhere and nothing is written for this: the app's log is only read. No ChatGPT login, private API, screen capture or accessibility is used (Claude's decision, explained to the user)
- When the ChatGPT app is not running, no dot bird is shown. A bird already shown goes away as an ended session's does. After the app restarts, a dot shows again from its next line in the new launch's log
- Starting Tomarigi (or reading log lines written before it started) makes no done event, chirp, readout or Recent activity row for messages from before; the bird just starts in the state they give
- When two dots are shown they can be told apart, as for any two sessions with the same name ("Display names")
- When the log has no dot lines (no dot, another app version that writes them differently, Windows or Linux), nothing is shown and nothing breaks
- Not checked: whether the app writes these lines while its window is closed. A dot message was logged once while the page was not visible (`documentVisible=false`, 2026-12-17). The user didn't want a dedicated check (「それひつよう？」), so it is checked from the logs of ordinary use; if lines stop while the window is closed, the bird is wrong then, and the user is told
- Checked by table tests over log lines shaped like the real ones (room ids made up): each state above, two dots in one log, the user's echo ignored, the timeout lines ignored, a dot message before any send, a send never answered, two dot messages in the same second right after a send (first keeps working, second is done), a log written across files of one launch, lines from before Tomarigi started making no event; and on this Mac by the parent: send to a dot in the ChatGPT app and watch the bird go working, stay working on the first reply, go done on the next message, and go needs reply after a reply with no follow-up

## Basic design

- A new agent adapter, "ChatGPT dots", in the same shape as the others ("Agents"): list sessions → read each into the shared `TailInfo` → liveness → the pid used for jumping. State, events and every surface after it stay agent-agnostic. The 10-minute needs-reply rule is the one exception that needs a time-based state; if it can't be expressed through `TailInfo` and `deriveState`, the detailed design says where it lives
- The quiet time before needs reply is 10 minutes, after the dot's first answer to a send or after a send it never answered (Claude's proposal, accepted; not measured: today's log has no work longer than about 2 minutes)
- From the log lines: a user send is `stage=client.send outcome=started`; a dot message is `stage=client.pubsub_received outcome=unmatched`, or a `room_fetch outcome=started` with `rendererWindowFocused=false` and `documentVisible=true` that has no send, dot message, reconnect or earlier such fetch of the same room within 2 seconds and no close or open of the whole live connection from 10 seconds before to 2 seconds after (a dot message the live connection didn't deliver; Claude's decision after the user's report above). The echo of the user's own message (`outcome=success`) and every other stage are not messages. Lines are applied 2 seconds late so the lines around a fetch are known. Known wrong case: the window not in front and something else making the app fetch the room (a message the user sent from another device) counts as a dot message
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
- `parseDotLine(line)`: a line counts only when it starts with an ISO time and has `event=orbit.messaging.stage`, `roomKind=dot` and `roomId=<32 hex>`. It is a send when it also has `stage=client.send` and `outcome=started`, a dot message when it has `stage=client.pubsub_received` and `outcome=unmatched` (with its `messageId` when that isn't `undefined`), a refetch when it has `stage=client.room_fetch`, `outcome=started`, `rendererWindowFocused=false` and `documentVisible=true`, a resubscribe when it is a `chatgpt_pubsub_topic_subscribed` line whose `topicId` is `calpico-room-live:<32 hex>` (that line has no `event` or `roomKind`), and a transport (room `""`, every room) when it is a `chatgpt_pubsub_transport_closed` / `_opened` line. `messageLines(lines)` keeps sends and dot messages, and a refetch as a dot message only when `refetchIsPartOfOther` is false: no send, dot message or resubscribe of its room within `DOT_REFETCH_PAIR_MS` (2 s) either side, no refetch of its room in the 2 s before it (a burst counts once), and no transport from `DOT_TRANSPORT_MS` (10 s) before to 2 s after. `DotLaunch.feed(chunks, now)` holds lines newer than `now − 2 s` (and those within 2 s before the first of them) in `pending` and applies them in a later poll, so a refetch and the live message written right after it but read in the next poll are judged together; it keeps the applied lines of the last 10 s in `recent` as context, so a transport read in an earlier poll still counts. Every other line, and a line whose time doesn't parse, gives nothing. Fields are read as `key=value` tokens split on spaces, so their order doesn't matter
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
- It stays needs reply until the next send or dot message. No `waiting` event is made for it (no chirp, no readout, no Recent activity row): the requirements ask for the bird to show needs reply, and a dot that only answered (the common case: 13 of the 21 sends in the log up to 14:43 JST had one answer only) would otherwise chirp 10 minutes after every short exchange (Claude's own decision). `replyWaitOf` finds no wait (no question tool, no card), so `waitingOn` and `question` are absent and the concierge sees a session in needs reply with nothing more
- `docs/design/agents.md` says needs reply comes only from a recorded wait; the line is extended there to name this exception

No text, so no bubble, summary, "?" check or anger mark:
- New `TailEvent` field `textUnknown?: true`: the log says a message came but not what it says
- `deriveSessionEvents` (`src/lib/session-events.ts`): an `assistant_text` with `textUnknown` isn't a filler reply (`isFillerReply(undefined)` is true today and would drop its done). That is the only change there; it gets the same done as any session's, with no `assistantText`
- `spokenReplyOf` still skips it (no text), so the view has no `reply`: no speech bubble, no turn verdict ("?" check), no summary request. The done readout is the fallback that names the session (`speakDoneEvent` without `assistantText`). The anger mark reads the user's text, which a send doesn't have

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
