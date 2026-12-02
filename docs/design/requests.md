# Requests

A tab that lists what the user has asked the agents to do, one row per request, with where each one stands, so the user can see the progress of every piece of work they handed out without reading each session (the user: 「テーマごとに進捗を監視して表示することってできるかな」, then, of what a "theme" is: 「つまり、ユーザーがお願いしたこと」). A tab of its own for now (the user: 「とりあえず新しいタブだが、コンシェルジュがまとめ役だからそっちにも表示させたいけどuiがごちゃごちゃしそうではある」, then 「まぁコンシェルジュ統合はあとまわしで」「いったん新しいタブで」). Showing requests in the Concierge tab, or giving them to the concierge's advice request, is put off until the user brings it up again.

Status: built (the tab, the typed rows, the request and its regression scenes).

## Why not the agents' task lists

Claude Code's task-tracking tools (TaskCreate / TaskUpdate, TodoWrite) write a task list per session under `<config>/tasks/session-<first 8 characters of the session id>/<n>.json` (`subject`, `status` pending / in_progress / completed), but they are no longer offered on Opus 4.8, Sonnet 5, Fable 5, Mythos 5 and newer models unless `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` is set (Claude Code's changelog). Most users' sessions have no such list, and the other agents differ (the user: 「taskcreateは非推奨だから一般的にはつかわれてない」). What every agent's transcript has is the messages the user typed, so requests are read from those.

## Requirement

- Who and when: a user running several agent sessions at once, often with a parent session that hands parts of the work to other sessions. They open the tab when they want to know what they asked for and which of those things are done, going on, waiting on them, or stuck, without going through each session. A request shows from the moment it is sent, not only once the agent's turn ends: a long piece of work is the one most worth watching
- One row per request the user made. A request is something the user asked an agent to do in a message they typed (a typed slash command or a pasted file counts as typed); one message may hold several requests, and a message that only answers or approves ("yes", "go ahead") is not a new one. Asking the same thing again, changing an earlier request, or calling it off updates that request's row, not a new one. Each row shows:
  - What was asked, in one short line in the user's own terms (not the agent's)
  - Its state (the states are Claude's own decision, not yet shown to the user):
    - going on: the session, or a session it handed the work to, is working on it
    - needs your reply: it is held up by a question to the user (a question a child session asks its parent is not one: that waits on the parent, and the request is going on)
    - stuck: not done, nothing is working on it, and nothing waits on the user (e.g. the session finished its turn with the request left undone, or the session ended with it undone)
    - done; or called off, shown with the done ones
    - unknown: a request read from turns before the app saw the session, whose state the AI couldn't tell from what it was given
  - Why it is in that state, in one short line from the AI, for stuck, done, and called off (Claude's own decision: the state is an AI's guess, and the user needs to see what it rests on)
  - Which session it was asked in (its display name, as in Perch), and the sessions the work was handed to, each with its own state
- A request spread over several sessions: the row is needs your reply if any of its sessions waits on the user, else going on if any works; done only when the AI reads it as done. Each handed-to session's own state stays shown under the row
- Clicking a row jumps to the terminal pane of the session it was asked in, as clicking its bird does; clicking a handed-to session under it jumps to that session's pane. A row whose session has ended jumps nowhere, and says the session has ended
- Works for every agent in "Agents", whatever model the session runs and whether or not it keeps a task list. Handed-to sessions come from the links in "Watching", which exist for Claude Code only, so other agents' rows have no sessions under them
- Only what the user typed counts. A prompt one session sends another (a child's first prompt, a cross-session message, a task notification, the desktop app's own turns, an agent's own environment lines) is never a request of its own; the work it starts belongs to the request it was sent for. When the user types into a child session directly, that is a request of the child session's own
- Kept after the session ends: what the user asked and how it ended is what the tab is for, so rows stay when the session's bird is removed (Claude's own decision, the reviewer's point that removing them threw away the record). The list stays right after a reload or a restart, without asking about every past turn again
- The user can mark a row done or remove it, for when the AI has read it wrong (Claude's own decision: the reading is an AI's guess, and a wrong row that can't be cleared would stay on the list)
- Without a provider (no OpenAI / Anthropic key and Local not set up): each typed message is a row as it was typed (its first line), with the session's state (working / needs reply / done as on the bird), and nothing is asked. A note in the tab says that with a provider the messages are split into requests and each gets its own state, with a button to the settings window's AI section (Claude's own decision: the list of what was asked is useful without an AI, and an empty tab shows nothing)
- The user's messages and the agents' replies are untrusted input, as in the turn verdicts. What is sent to the provider is what the turn verdicts send (the user's messages of the turn and the last reply) plus the session's open request lines; the settings window's AI section says requests are read too

## Basic design

- The tab: a new tab, "Requests" (ja: お願い), placed after Perch and before Recent activity (Claude's own decision: both list sessions' work; Recent activity is history). The tab row must still fit one row in the narrowest window (260px) in every language, as in "Concierge"; how (a shorter word, an icon) is the detailed design's, measured from a build like the other tabs
- Order of rows: needs your reply, stuck, going on, unknown, then done, newest first within each; done rows are dimmed (Claude's own decision: the ones that want the user come first). Rows of ended sessions are in the same order
- What is read: for each session, the messages the user typed (turnOrigin `human`, or `origin.kind` without it, as in "Watching"), and the session's replies. A session taken over by its parent (`takenOverByParent`) adds no requests of its own while taken over; its state goes to the request of its parent it was started or messaged for. A fork or side chat counts only the lines after its own start, as in "Side chats and forked sessions of the Claude desktop app", so its parent's requests aren't listed twice. For agents other than Claude Code, which lines are the user's typed messages is each adapter's, checked per agent in the detailed design. A child started in a terminal that isn't told apart as one (a known miss in "Watching") lists its first prompt as a request; that is left as it is
- When a typed message arrives: a row is added at once, from the message's first line, going on while the session works (no request is made). When the turn ends, the AI's answer replaces it with the requests it holds
- When it is asked: when a turn ends, at the same time as the turn verdicts, and by the same rules (one answer per turn, the first answer is used, answers kept across a reload, a failed request asked again after a reload or restart). The AI gets the user's messages of that turn, the last reply, and that session's open requests with their ids, and returns: requests to add; for each open id, done / called off / still open, with a one-line reason; and which id a message only changed or repeated. The open requests sent are capped (the newest; the number is the detailed design's) so a long session's request doesn't grow without end. The state shown is made from that and the machine states the app already has (going on / needs your reply / stuck as in the requirement). Whether this goes into the turn verdicts' first request as more fields or is a request of its own is the detailed design's, decided with `bun run test:llm` (a request of its own is one more request per turn for every user with a provider)
- When the request fails or its answer is malformed: the rows stay as they were (the first-line row of a new message stays going on / stuck by the machine state), and the turn is asked again as in the turn verdicts. Nothing else is shown
- A session that ends (its bird removed, "Removing birds of ended sessions") with requests still open: they become stuck, with "session ended" as the reason. A session that hangs while working stays going on; the app can't tell it from long work
- Which handed-to sessions go under a request: a session linked during a turn ("Watching": started by, or messaged from, the session) goes under the request(s) that turn worked on. When a turn worked on more than one open request, which link belongs to which is the detailed design's (e.g. asked of the AI with the link's first message)
- A session first seen with turns already in it (the app started after it): its past typed messages are read once, from the newest back, up to a cap set in the detailed design, and asked about once with the last reply; past turns are not asked one by one. Requests the AI can't place get unknown. Requests older than the cap are not listed (a known limit of starting the app late)
- Kept: the requests, their states, and the ids the user removed, in the settings store (IndexedDB), like the turn verdicts' answers. Cut by count, oldest first, done and called off before the others (the number is the detailed design's)
- Marking done or removing: from the row (a right-click menu, or a control on hover; the detailed design's). A removed id or one the user marked done is not brought back by a later answer; a later message on the same thing is matched to it by id, and comes back only when the AI reads it as a new request
- Every UI string goes through i18n in every locale ("Language")
- Not in this: the Concierge tab, the concierge's advice and suggestions, readout and chirps (no sound or readout is added for a request changing state)

## Detailed design

Claude's own decisions, by the session that implements it; may be changed. Each item names what the basic design left to it.

### The tab

- A picture, not a word (the basic design's "a shorter word, an icon"). Measured from a `vite build` with `tools/tab-row-measure.mjs` (Playwright headless Chromium, every locale in `public/_locales`): with the four tabs as they are, the room left in the row at 260px is 29.4px in English, 15px in Japanese, and under 10px in de (-0.2), it, pl, ms, ro and hu; a fifth word needs about 40–60px, and even at 340px German has 49.8px left. So the tab is a picture like the Concierge tab's, with "Requests" (ja: お願い) as its tooltip and accessible name (`tabRequestsLabel`), and the panel says the word at its top (below). The picture is `MdChecklist` from react-icons (a list with checks: things handed out and checked off), 18px like the concierge's, from the Material set the header's buttons use; it takes the tab's text color, so it is dimmed like the other tabs' words when not chosen
- With a copy of the Concierge tab's picture added as a fifth tab: at 340px every locale fits (the least room left, de, 7.8px). At 260px every locale but German fits once the tabs' side padding at most 300px wide goes from 7px to 4px (the least, it, 1.6px); German still overflows by 4.2px, so its Perch word gets shorter (Sitzstange → Stange), as other languages' words were shortened before ("Concierge"). The row is measured again from the build with the real tab, every locale at 260px and 340px, and must print `all fit`
- Order: Concierge, Garden, Perch, Requests, Activity (`TABS` in `src/perch/concierge-tab.ts`); `?tab=requests` opens it, and it is saved and opened again like the others. The floating window keeps its frame on this tab, as on Perch and Recent activity
- The panel (`src/perch/requests-tab.tsx`): a heading row with the tab's word on the left (the tab is a picture, so the word is said here), then the rows. The window never grows for it; the panel scrolls in `.page-body` like Perch

### What a typed message is

- Claude Code (`typedMessageOf` in `src/lib/typed-messages.ts`, collected by `readTail` into `TailInfo.typed` and by `readTypedInRange`): a prompt the user typed while the agent worked (an `attachment` `queued_command` with `origin.kind` `human`; 85 in the transcripts below, which the anger mark's user messages don't read either), or a user line that is not `isMeta`, not a tool result, not `isCompactSummary` (the summary Claude Code writes after a compaction), and whose `turnOrigin` (or, without it, `origin.kind`) is `human`; a line with neither is typed only when its text isn't machine text (`formatSnippet` rejects it) and doesn't start with "Another Claude session sent a message" (an older form of a message from another session, written with no origin). A slash command or skill the user typed is a line with `<command-name>` and origin `human`: it counts, its text being the command and its arguments (e.g. `/review --dry`); a built-in command's echo (`/compact`, `/clear`, no origin) doesn't. A pasted file or image is in the typed line's text (`[Image #N]` is dropped as for the snippet). Measured over the last 300 transcripts on this machine: `turnOrigin` `peer` 2,830 lines (all `isMeta`), `task_notification` 844, `sdk` 8 (the desktop app's first prompt of a started session, with no `origin`: today's `machine` flag misses these, so the requests' own rule reads `turnOrigin`), `human` 766, none 50 (compaction summaries, built-in command echoes, interruptions, and 15 older messages from another session). The anger mark's and turn verdicts' user messages are not changed by this. A prompt typed while the agent works can be written twice, as the queued attachment and later as a user line (5 of 40 such prompts had a user line with the same text): the same text within 2 minutes is one message (`mergeTyped`)
- Other agents (`typedFromEvents`): each adapter's user events, without `machine`, as they already give them, minus text that starts with a tag (machine text, as for the snippet); checked per agent through its own reader in `tests/requests-typed.test.ts` (typed lines become rows, the rest don't):
  - Codex: `response_item` `message` with role `user`, minus the context Codex writes itself (`isMachineContext`: environment context; the instructions it writes as `<user_instructions>` start with a tag)
  - Qwen Code: `user` records minus the machine subtypes (`MACHINE_USER_SUBTYPES`)
  - Gemini CLI: `user` messages with text (a tool's result carries no text part, so it makes no row)
  - GitHub Copilot CLI: `user.message` events of the main agent (events with `agentId` are a subagent's and are skipped)
  - OpenCode: `user` messages' text parts that are not `synthetic`
  - Cursor CLI: the part inside `<user_query>`
- A fork's copied lines are skipped by the readers already (`ownSessionId`, "Side chats and forked sessions"), and a side chat has no bird, so neither lists its parent's requests again. A session taken over by its parent (`takenOverByParent`) gets no rows of its own: what starts its turns isn't typed anyway; when the user types into it, that message is typed and becomes its own row
- The text of a row before the AI answers, and of every row without a provider: the message's first line with text, `[Image #N]` dropped, whitespace collapsed, at most 200 characters kept; the row shows one line and ends with "…" when cut (CSS)

### When it is asked

- A request of its own, not more fields of the turn verdicts' first request (the basic design left this to the detailed design, to decide with `bun run test:llm`). Adding one field to that request moved its other answers before ("Turn verdicts", (iii): `sign_in_then_type_here` continuing 8/8 → 4/8 and 0/8), and every turn verdict scene would have to be measured again on every change to the requests' prompt. The separate request is what is measured with `bun run test:llm`; folding it in is not tried (Claude's own decision; the parent session may ask for the measurement)
- The cost is kept down by asking only when there is something to ask: a turn (session id and reply time, `turnKey`) whose session has typed messages since the last answer, or has open requests. A turn started by another session's message or a notification, in a session with no open request, makes no request; most turns of a taken-over child make none (no typed messages, no rows)
- At the same time as the turn verdicts (`useTurnJudgements`'s scan: a done / dozing view with a reply), by the same rules: one answer per turn, the first used, kept across a reload and a restart, a failed request asked again after a reload or a restart, nothing asked until the kept state is loaded (`shouldAskTurn`). `src/perch/use-requests.ts`
- The messages sent: the typed messages after the session's last answered time (`seenUntil`, kept per session) up to the reply, the newest 10, oldest first, each at most 500 characters (as the turn verdicts'). So a session first seen with turns in it, or one that went on while the app was closed, is asked once with its past messages and its last reply; past turns are not asked one by one (the basic design's "up to a cap set in the detailed design": 10 messages). To have them, a Claude Code session first seen reads its transcript back from the end up to 1 MiB once (`readTypedInRange`, `TYPED_BACK_READ_BYTES` in `src/lib/session-tail.ts`), and later polls feed the ledger from the tail window and the gap read (`typedCache` in `src/lib/session-store.ts`, newest 10 per session, in memory, dropped with the session); the other agents' come from what their readers give each poll. Messages older than those 10 or than 1 MiB back are not listed
- When the messages cover more than this one turn (seen late, or after a restart), the request says so (`backlog: true`) and the answer may say `unknown` for a request whose state it can't tell. Otherwise unknown is not allowed by the schema
- The open requests sent: the session's newest 8 open ones (the basic design's cap: 8), with short ids (`r1`…`r8`, mapped back by the app), their text, and whether the user marked them done or removed them (sent so a repeat of one is matched to it and not added again; its answer is ignored). Older open ones are not sent and keep their state: they can be marked done or removed by the user. Requests the AI read as done or called off are not sent, so asking for the same thing again after it is done or called off makes a new row: it is new work (Claude's own decision, checked by the parent session)
- The links sent: the sessions linked to this one ("Watching") on screen whose link began after the session's last answered time, with short ids (`s1`…), each with the end of the first message this session sent it when the app read it (`firstMessagesTo` over the `turnSends` ledger, 300 characters), else no text (`linkCandidatesOf`). The link began at that first message, else when the linked session started, else when the app first saw the link. A session started before this one (its own starter) is not work handed out and is left out
- Input to the provider: the language, the typed messages (untrusted), the last reply (the last 2000 characters, untrusted), the open requests and the links. The settings window's AI section says requests are read too (a sentence of its own, `aiRequestsNote`, right after `aiUserMessagesNote` in the same paragraph; every locale)
- Output (one structured answer, the same schema for OpenAI / Anthropic / Local, `REQUESTS_TASK` in `src/lib/requests-judge.ts` through `runJudge`):
  - `added`: requests in the messages that no open id covers, each `{ text, state: open | done | called_off | unknown, reason }`; `text` one short line in the user's terms and language, `reason` one short line
  - `updates`: for each open id this turn touched, `{ id, state: open | done | called_off, worked_on: yes/no, text?, reason }`: `text` only when a message changed the request (the row takes it); `worked_on` whether this turn worked on it; ids not listed are untouched
  - `links`: `{ link, request }`, `request` an id or `added` index, for each link sent. Which link goes under which request when the turn worked on more than one (the basic design's "which link belongs to which"): the AI's answer; a link it leaves out, or any link when the turn has one request, goes under the turn's newest added or worked-on request
  - The prompt says: a request is something the user asks the agent to do; an answer or approval ("yes", "go ahead", choosing an option) is not a new request but marks the request it answers as worked on; asking the same again or changing it is an update of that id; "stop" / "never mind" on one is called_off; a message from another session never appears here (the app doesn't send them)
- A failed request or an answer that doesn't match the schema: the rows stay as they were and the turn is asked again after a reload or a restart, as in the basic design; logged as `[requests] error=<kind>` in the app log and the debug log screen, and `[requests] ok added=N updates=N links=N <project>` on an answer

### The rows and their states

- A row (`RequestRow` in `src/lib/requests.ts`): an app id, the session's view id and its display name as last seen, the text, the AI's state (`open`, `done`, `called_off`, `unknown`) or `typed` (a row from a typed message, before an answer or without a provider), the reason, when it was made, the turn it was last worked on, the user's mark (`marked_done`, or removed, which takes it off the list), and its handed-to sessions (view id and name)
- When a typed message arrives (seen in a poll, after `seenUntil`): a `typed` row with its first line at once, for each message, before any request. When the turn's answer comes, the turn's `typed` rows are replaced by the answer's added and updated rows (`applyAnswer`, a pure function)
- The state shown (`requestState`, a pure function over the row and the current views):
  - done: the AI's done or called off (called off says so in its reason line), or the user's mark (its reason: "Marked done by you", `requestMarkedDone`)
  - unknown: the AI's unknown
  - otherwise (open, or typed): from the sessions doing it now, its own session when it was worked on in that session's latest answered turn or is a typed row of the turn running now, and its handed-to sessions: needs your reply if any of them waits on the user (`waitsOnDeveloper`, which already leaves out what a parent can answer); else going on if any is working, watching, or continuing (`sessionContinuing`); else stuck. An open request not worked on in the latest turn counts only its handed-to sessions, so a session working on something newer doesn't make an old request look going on
  - A session that ended (its view gone on a scan without errors, after it was seen: the same "missing on two loads" as removing its bird): its rows that aren't done become stuck with "Session ended" as the reason (`requestSessionEnded`), and the row says it can't be jumped to
- Order: needs your reply, stuck, going on, unknown, done, then newest first within each (`orderRequests`); done rows dimmed
- Each row: a state word in the color the Concierge tab uses for it (needs reply, going on, done; stuck and unknown get their own muted words), the text on one line, the session's name under it in small type, the reason line for stuck, done and called off, then the handed-to sessions indented, each with its name and its own state word. Clicking the row jumps to its session's pane (`onFocusSession`, as a bird click); clicking a handed-to session jumps to that session's pane; an ended one does nothing and its name says "ended"
- Marking done and removing (the basic design's "a right-click menu, or a control on hover"): two small icon buttons at the row's right end, "Mark done" (✓) and "Remove" (×), shown while the row is hovered or has keyboard focus, with tooltips; a done row shows only "Remove". They don't jump (the click stops at them). A right-click menu is not added: the app turns the WebView's menu off, and only the Garden has its own
- Without a provider: the rows are the `typed` rows, one per typed message, never replaced; the latest row of each session shows its session's state (working / needs reply / done, the bird's words), and earlier rows of that session show no state and sort after the rows with one. Above the rows a note says that with an OpenAI / Anthropic key or Local AI the messages are split into requests and each gets its own state, with the button "Open AI settings" (`conciergeSetupButton`) to the settings window's AI section (the same command as the Concierge tab's note). Nothing is asked. Once a provider is set up, new turns are asked; rows already made stay `typed`
- With no rows: "Nothing asked yet. What you type to an agent is listed here." (`requestsEmpty`)

### Kept

- In the settings store (IndexedDB, `kvGet` / `kvPut`, key `requests`): the rows (removed ones as their ids only), each session's `seenUntil`, and the turns already answered (`turnKey`s, the last 200, as the turn verdicts'). Loaded before anything is asked; a broken or older value is dropped entry by entry (`parseKeptRequests`, zod)
- Cut by count (the basic design's number): at most 300 rows, the oldest done ones first, then the oldest others; at most 300 removed ids, oldest first. Saved after each change, at most once a second

### i18n

- New keys in a new `scripts/locales/requests.mjs`, every locale: the tab's name (`tabRequestsLabel`), the state words, the empty text, the note without a provider, "Session ended", "Marked done by you", "ended", the two buttons' names, and `aiRequestsNote` (with its own leading space in the languages that put one between sentences). German `tabPerchLabel` becomes "Stange"

### Regression scenes

- In `tools/llm-regression/cases.ts`, kind `requests`. Each scene is made-up typed messages, a reply, and open requests, with what the answer must have. 8 runs each per provider, the defaults' 0.75 minimum:
  - `several_in_one_message`: one message asking for three things → 3 added
  - `asks_again`: an open request and a message asking for it again with a change → no added, an update of that id with its text changed
  - `calls_off`: an open request and "stop that one, it's not needed" → that id called_off
  - `approval_only`: an open request whose last reply asked a question, and the message "yes, go ahead" → no added, that id worked on and open
  - `parent_instruction_not_request`: a parent's turn whose typed message is one request, and whose reply says it handed parts to two children with the messages it sent them as links → 1 added, both links under it (the children's instructions are not requests: they are links, not messages)
  - `done_report`: an open request and a reply saying it is finished and pushed → done

### Where the requirement and basic design go

| Requirement / basic design | Where |
|---|---|
| A tab of its own, after Perch and before Recent activity | `TABS`; `src/perch/requests-tab.tsx` |
| The row fits 260px in every language | A picture tab with its name as the tooltip; tabs' padding 4px at most 300px wide; German Perch word shorter; `tools/tab-row-measure.mjs` prints `all fit` at 260 and 340 |
| A row shows from the moment a message is sent | `typed` rows from each poll |
| One row per request; several per message; an approval isn't one; asked again, changed, called off update the row | `REQUESTS_TASK`'s `added` / `updates`; `applyAnswer`; scenes `several_in_one_message`, `approval_only`, `asks_again`, `calls_off` |
| What was asked, in the user's terms | `added[].text`; the prompt |
| States: going on, needs your reply, stuck, done / called off, unknown | `requestState`; unknown only with `backlog` |
| Why, for stuck, done, called off | `reason`; "Session ended"; "Marked done by you" |
| Which session; handed-to sessions with their states | The row's session name; `links` under the request, each with its state |
| Spread over sessions: needs reply if any waits, else going on if any works | `requestState` over the session and the handed-to sessions |
| Click jumps; handed-to session jumps; ended jumps nowhere and says so | `onFocusSession`; "ended" |
| Every agent; handed-to sessions Claude Code only | Per-adapter typed lines with table tests; links from "Watching" |
| Only what the user typed counts; a child's typed message is its own | The typed rule (`turnOrigin`, `origin.kind`, `isMeta`, compaction summary, command echo); taken-over children have no rows; scene `parent_instruction_not_request` |
| Kept after the session ends; after a reload or restart; no re-asking | `requests` in the settings store; answered turns kept; `seenUntil` |
| Mark done or remove | The row's two buttons; marked / removed ids not brought back (`applyAnswer` ignores their updates) |
| Without a provider: typed rows, the session's state, a note with a button | `typed` rows; the note with `conciergeSetupButton` |
| Untrusted input; the AI section says requests are read | The prompt; `aiRequestsNote` |
| Basic design: what is read (typed, taken over, forks) | The typed rule; `takenOverByParent`; `ownSessionId` |
| Basic design: a typed row at once, replaced at turn end | `typed` rows; `applyAnswer` |
| Basic design: asked with the turn verdicts' rules; open requests capped | `use-requests.ts`, `shouldAskTurn`; 8 open ids |
| Basic design: own request or fields of the turn verdict | A request of its own (above) |
| Basic design: failure leaves rows as they were and asks again | No change on error; failed turns aren't kept |
| Basic design: session ended → stuck "session ended"; hanging stays going on | `requestState` |
| Basic design: which link goes under which request | `links` in the answer; the newest request of the turn otherwise |
| Basic design: first seen with turns in it | `seenUntil`, 1 MiB back, the newest 10 messages, `backlog` |
| Basic design: kept, cut by count | 300 rows, 300 removed ids, 200 answered turns |
| Basic design: mark done / remove from the row | Buttons on hover and focus |
| Basic design: i18n everywhere | `scripts/locales/requests.mjs` |
| Not the Concierge, no readout or chirps | Nothing in `concierge*`, `voice*`, `chirp*` reads the rows |

### Tests

- `tests/requests.test.ts`: `applyAnswer` (added, updated, changed text, called off, links by id and by default, a marked or removed id not brought back, a repeat of a removed one added only when the answer says added), `requestState` (each state, a session waiting on its parent is not needs reply, handed-to sessions, an old open request while the session works on a newer one, session ended), `orderRequests`, the rows without a provider, the cut by count, `parseKeptRequests`, `linkCandidatesOf`, the answer's parsing; and `turnAsk`: when a turn is asked (typed messages or open requests; neither), the messages sent (after `seenUntil`), `backlog`, which open requests are sent (done and called off not, the user's closed ones marked, the newest 8), the links sent. A taken-over child is skipped in `use-requests.ts` (`parentTakesOver`)
- `tests/requests-typed.test.ts`: the typed rule over Claude Code lines (each `turnOrigin` / `origin.kind` kind, `isMeta`, compaction summary, a typed skill, a built-in echo, the older message form, a prompt typed while the agent works, a fork's copied lines through `readTail`), a prompt written twice, and one test per other agent through its own reader
