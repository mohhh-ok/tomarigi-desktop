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
- Not checked yet, checked by the parent before this is called done: whether the app writes these lines while its window is closed or hidden. If it doesn't, the bird is wrong while the window is away, and the user is told
- Checked by table tests over log lines shaped like the real ones (room ids made up): each state above, two dots in one log, the user's echo ignored, the timeout lines ignored, a dot message before any send, a send never answered, two dot messages in the same second right after a send (first keeps working, second is done), a log written across files of one launch, lines from before Tomarigi started making no event; and on this Mac by the parent: send to a dot in the ChatGPT app and watch the bird go working, stay working on the first reply, go done on the next message, and go needs reply after a reply with no follow-up

## Basic design

- A new agent adapter, "ChatGPT dots", in the same shape as the others ("Agents"): list sessions → read each into the shared `TailInfo` → liveness → the pid used for jumping. State, events and every surface after it stay agent-agnostic. The 10-minute needs-reply rule is the one exception that needs a time-based state; if it can't be expressed through `TailInfo` and `deriveState`, the detailed design says where it lives
- The quiet time before needs reply is 10 minutes, after the dot's first answer to a send or after a send it never answered (Claude's proposal, accepted; not measured: today's log has no work longer than about 2 minutes)
- From the log lines: a user send is `stage=client.send outcome=started`; a dot message is `stage=client.pubsub_received outcome=unmatched`; the echo of the user's own message (`outcome=success`) and every other stage are not messages
- A session is one `roomId` with `roomKind=dot`. Its lines are gathered across every log file of the current and the previous day's folders (a launch writes several files, and a chat can run past midnight)
- Liveness: the session is alive while the ChatGPT app's main process (`/Applications/ChatGPT.app/Contents/MacOS/ChatGPT`) runs; the jump pid is that process. Only rooms with a line in the running launch's log files are shown (a launch's files carry its pid in their names)
- Display name: "ChatGPT dot" (the log carries no dot name); two at once are told apart the way "Display names" tells same-named sessions apart
- macOS only: the log path is known only there. On Windows and Linux the adapter reads nothing until the ChatGPT app's log there is checked on a real machine (Claude's decision)
- Read-only and incremental: the log files belong to the ChatGPT app, which also decides how long they stay. Tomarigi writes nothing for this adapter and keeps only per-file offsets and per-room state in memory
- The format is not a public spec, like every agent's transcript. Lines that don't match are skipped, never guessed from

## Detailed design

To be written by the session implementing it, then checked against the two sections above before implementing.
