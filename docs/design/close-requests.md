# Close requests

## Closing a pane after the answer (#80)

Requirement: resuming work invalidates the previous answer, even on a quick restart. The user can close the specific Ghostty pane from the report flow after a positive answer, including when Codex terminals share an app-server. Verify this through a real session's request, answer and resulting action.

Basic design: keep jumping to the session separate from closing it. Offer an explicit close action alongside a current positive answer for a uniquely identified, supported pane. Recheck the answer and target at the time of the action. Never close a different pane, a whole group, or a session that resumed. Keep navigation available where closing is unsupported. Check other terminal apps for equivalent support.

From a report's window the user asks the session that sent it whether the session can be closed; the session checks, gets ready to be closed, and answers "it can be closed" or "not yet, because …", and the concierge shows that answer, so the user can close sessions on the session's own word without reading each one (the user: 「tomarigireportで、終了リクエストボタンを作って欲しい。もくてきは、閉じていいかをせっしょんにはんだんさせて、閉じていいというげんちをとること。ユーザーは楽に判断してそれをとじれるようになる。」). Name: 終了リクエスト / close request (the user's word).

Decisions the user made: the answer is shown in the app, not only written in the conversation (「アプリにも出す」); the session does the preparations that can be undone before answering, not only judge (「片付けてから答える」).

Status: built. Checked on the real app with Claude Code and with Codex, from the press to the answer on the line: a Codex session answering from inside its sandbox, and a Codex child's report answered by its parent while the parent waited on the child in its own turn (the line moves to the parent). Also with Claude Code, with nothing written: right after the report was sent, after the conversation was summarized while the report waited, and with a Stop hook of 12 s (#82); the answer came in 6 to 25 s, and its line stayed once the lines that end a turn were left out ("The steps the page takes"). Not yet checked on the real app, so C11 is not fully passed: a Codex parent whose turn had already ended when its child got the request ("Checked before designing"), and the "no answer" line (checked by tests only).

## The user's first minutes

1. A session sends a report (see "Reports"). The user reads it in the report window and, besides "Send to AI", sees the close request button
2. The user presses it, with or without comments written. The window closes as after "Send to AI"
3. The concierge says 「<session name> が閉じてよいか確かめています。答えはこの行に出ます」 at once
4. The session answers the comments if there are any, then checks what closing it would lose, does the preparations that can be undone, and answers
5. The concierge's line changes to 「<session name> は閉じて大丈夫です。押すとそのペインに移ります」, or 「<session name> はまだ閉じられません。残っているのは、<reason>。詳しい答えはペインにあります」. On a supported pane the answer has separate actions to jump to the pane and to close it.
6. In the Garden and Concierge, show each verified pane's close button as soon as it is ready. A press immediately dismisses the line. If the close fails, show the error and allow a retry while the pane is still verified.

## Requirements

- C1. Every report window that is still waiting for the user has a close request button beside "Send to AI". It can be pressed with nothing written; what the user wrote (comments, the note, attachments) is sent with it, so one press both sends the comments and asks (Claude's decision). A withdrawn report (the agent no longer waits) has no such button, since nothing can reach the session; one withdrawn at the moment of the press is handled as "Send to AI" is then (the window says the agent no longer waits, and nothing is asked)
  - Scope: the button is on reports, as the user asked (「tomarigireportで」). A session with no report waiting can't be asked from the app: the report's reply is the only way the app reaches a session today. Asking any session (from its bird, say) is left until the user asks for it
- C2. After the press, the session that sent the report answers the comments as for "Send to AI", then decides whether it can be closed: whether closing it now would lose something that exists only in it (work in progress, background work it started, sub-sessions or child sessions it started, results it hasn't saved, questions to the user still open, things it promised another session, uncommitted or unpushed work of its own)
- C3. Before answering, the session does the preparations that can be undone and that need no decision from the user (closing child sessions that have finished and whose work is taken in, writing its remaining tasks somewhere that outlives it, stopping servers it started). It never does what can't be undone, what belongs to the user or to another session, or what needs the user's say (pushing, discarding work not taken in, touching another session's changes): each of those is a reason it can't be closed yet (the user's decision: 「片付けてから答える」)
- C4. The session gives its answer both in the conversation (in full: what it did, and each reason with what would make it closable) and to the app (closable, or not yet with a short reason)
- C5. The concierge shows, per session, one line from the press until the line goes:
  - checking: 「<name> が閉じてよいか確かめています。答えはこの行に出ます」
  - closable with a verified pane: 「<name> は閉じて大丈夫です。」 followed by 「ペインに移動」 and 「ペインを閉じる」. Otherwise: 「<name> は閉じて大丈夫です。押すとそのペインに移ります」, or on a line that can't be clicked (no pane to jump to) 「<name> は閉じて大丈夫です。ペインから閉じてください」, so the line says what to do next and never promises a click that does nothing (user-reviewer's review of the real window)
  - not yet: 「<name> はまだ閉じられません。残っているのは、<reason>。詳しい答えはペインにあります」
  - no answer: the session finished what it was doing after the request without answering the app (it failed, was stopped, or ignored the request): 「<name> から、閉じてよいかの返事がまだありません」. Without this the user would wait on "checking" forever (Claude's decision)
  Clicking the jump link or a linked answer jumps to that session's terminal pane (a chick's line to its parent's pane), as clicking its bird does. Shown in the Garden's concierge bubble and in the Concierge tab, in every build, like the report lines
- C6. A line that turns closable, not yet or no answer is read aloud once when "Read aloud" is on, as a report line is
- C7. The line goes when the session is closed (its bird is removed), or when the session starts working again after it has answered and finished, whether the user typed to it or it woke by itself (a background job ended, another session's message): the answer may no longer hold (Claude's decision). A new press on a later report replaces the session's line
- C7a. The session's latest answer counts: a second answer replaces the first. An answer from a session with no request standing (no line) is not shown (Claude's decision: the line is the reply to the user's press)
- C8. When the report came from a chick (a subagent), the request is about the session the chick belongs to: that session decides and answers, and the line is that session's
- C9. When the session can't give its answer to the app (Tomarigi isn't running, the command fails), the answer is still in the conversation, and the session says in one line that the app didn't get it
- C10. Works in Claude Code and Codex, on macOS, Windows and Linux, wherever reports work
- C11. Pass: on a dev run, a Claude Code session and a Codex session each send a report; pressing the button with and without comments gives the checking line at once, then closable or not yet with the reason; the click jumps to the pane; closing the session removes the line; typing to the session after the answer removes the line; a session that ignores the request ends with the no-answer line

## Basic design

- The report's reply JSON (the skill's output, an outside data shape) gets `"closeRequest": true` beside `status: "sent"`. `comments` and `note` are as for "Send to AI" and may be empty. Without the field, nothing changes for agents that don't know it. `closed` and `replaced` never carry it
- The session answers to the app with the skill's own command (the command's form is Claude's decision), in one of two forms, which return at once and print one JSON line like the report command: `send --closable` and `send --not-closable "<reason>"`. The session is found from the same environment variables as a report (`CLAUDE_CODE_SESSION_ID`, `CODEX_THREAD_ID`), and the answer goes through the same folder (and, from Codex's sandbox, the same handover folder) as a report. Errors use the report command's reasons (`not-running`, `cant-write`, `sandboxed`, `no-session`, …). Reason: no new command or install for the agent; the skill already explains how to run `send` in each agent
- `SKILL.md` says what to do on `closeRequest`, in the agent-neutral terms of C2 and C3 (what to check, what may be done, what never), and the order: comments first, then the preparations, then the answer to the app, then the full answer in the conversation. A chick that gets `closeRequest` hands it to its parent session in its result, and the parent answers (C8). The text stays generic: no user's own tools or rules are named
- The reason the concierge shows is cut to 80 characters with 「…」; the full reason is in the conversation (Claude's decision: the bubble is small, and the line is a pointer to the pane)
- Lines sit with the report lines (above the advice), newest first, under the same Garden limit (3, then 「ほか N 件」). Their icon differs from the report line's
- What is kept: one small file per session with a request (under 1 KB: the session, the state, the reason, times), rewritten on each change, deleted when its line goes (C7). At start, files of sessions with no bird are deleted. So at most one file per live session, however long the app is used. Survives a restart of the app, so the line shows again
- "No answer" (C5) and "starts working again" (C7) are read from the bird's state ("Bird states"), which every agent has: after the press, the session has been working and is then no longer working (done, needs reply, dozing) with no answer recorded. Checked against real transcripts for both agents in "Checked before designing": "working, then not" is counted from a write after the press, since Claude Code may have ended its turn before the press and starts a new one when the reply comes, and Codex waits in the foreground inside one turn
- A chick (C8): a chick shares its parent's session id, so the answer from the parent lands on the parent's line. How the chick hands the request up, and what happens when the chick has already ended, is for the detailed design to check in Claude Code and Codex
- Not sent to the concierge's advice request or to the plugins (as the report lines aren't)
- The button's label and the lines' words are checked by `user-reviewer` before the user sees them; 終了リクエスト is the user's word for the button and the starting point

## Reports from a session that can already be closed

The user: 「tomarigi reportにおくるときに、セッションを閉じていいというフラグをつけるのどうだろう」. Of the choices offered, the user chose that one press on the report ends it and closes the pane (「1回で閉じられるようにする」), over only showing that the session can be closed. Everything else below is Claude's decision.

Status: built (the section of the same name under "Detailed design"). F11 was gone through in the app, in Ghostty, on panes opened for it, with their list compared before and after. The press closed the session's pane and no other with Claude Code, and with Codex as a process of its own, on the shared app-server it starts by itself, and with `--remote`. Also seen: something written and removed, something typed to the session, a press that failed (the report stayed, and the next press closed the pane), a session ended by hand and a pane closed with ⌘W while the report was open, a subagent's report, and one without the flag. Not tried in the app: tmux, a press while someone types in a Codex pane, and the permission refused.

### The user's first minutes with such a report

1. A session finishes its work, checks what closing it would lose and does the preparations (C2, C3) before it sends its last report, and sends the report saying it can be closed
2. The user opens the report and sees that the session can be closed once the report is read
3. At the end of the report, beside the read button, the user presses the button that closes the session. The report ends and the session's pane closes. Nothing else has to be waited for or pressed

### Requirements for such a report

- F1. A session can say, when it sends a report, that it can be closed once the report is read. It says so only when C2 finds nothing that closing would lose, after C3's preparations, and when the report asks the user nothing, in its text either
- F2. The report's window tells the user so before they reach the end of the report
- F3. One press at the end of the report ends the report and closes that session's pane. The read button stays, for a user who wants to keep the session. The two buttons' words make plain what each one closes
- F4. With anything written (a comment, an answer, the note, an attachment), the user can't close by F3's press, as no one would be left to answer; the window says why, and "Send to AI" works as always. Removing what was written brings the press back
- F5. When the session has started on something new since it sent the report (the user typed to it, or it woke by itself), its word no longer holds (as C7): the window, also one already open, takes the press away, says that the session has started on something else, and points to the close request button (C1)
- F6. When the pane can't be closed from the app (a terminal other than those #80 supports, Windows, or a pane that can't be told for certain), the window still says the session can be closed, offers no press that closes, and says to close it from its pane. When the session is then closed there, or ends by itself, with nothing written, a report open in the window stays and can be read on: in place of the notice that the agent no longer waits, one line says only that the session was closed, and closing the report asks nothing. (Whether the user closed the session or it ended by itself can't be told apart, and the user may be in the middle of reading.) The line of a report not open goes as R9 has it. When only the permission to control the terminal is missing, the window offers to give it, as the jump to the session does
- F7. A press never closes a pane other than that of the session that sent the report, nor a session that has started again. If the pane doesn't close, the report stays open and says so, and the other buttons still work. If it closes, the window never says the agent no longer waits
- F8. A press never makes another report the user hasn't handled go away. A session with another report waiting can't say it can be closed, and a session that sends another report later has started on something new (F5)
- F9. Only the session itself can say it can be closed. A report from a subagent never offers the press
- F10. Works for Claude Code and Codex wherever #80 can close a pane. A report without the flag, and the close request button, are unchanged
- F11. Pass: on a dev run, a Claude Code session and a Codex session (its own process, and a shared app-server) each send a report with the flag, and one press ends the report and closes that pane and no other. Writing a comment takes the press away, and removing it brings it back. Typing to the session while the report is open takes the press away with the reason. A failed close leaves the report usable. Where panes can't be closed, the window says to close it by hand, and after doing so the open report can still be read, with one line saying the session was closed. A subagent's report with the flag offers no press. A report without the flag is unchanged
- F12. A session that sent a report without the flag, and later has nothing left to do or wait for, sends one short report with the flag instead of only writing so in the conversation, whether the last thing went by the user reading or closing the report, the session finishing what the user asked for after it, a job ending or another session's message. It isn't sent again until more work is done, and not in place of the answer to a close request, nor by a subagent. A session that has sent no report doesn't send one, so users who only get short replies aren't sent closing reports (proposed by Claude, approved by the user: 「直して」). Before, a report was read, a promise to another session was settled later, and the session wrote only in the conversation that nothing was left, so the user never got the word that it had finished. This is a rule in the skill's text, so it can still be missed. The app doesn't guess from the replies that a session can be closed: only the session can tell what closing would lose (Claude's decision)

### Basic design of such a report

- The command: `send --closable <path to the report.md>`. `send --closable` with no path stays the answer to a close request
- The command refuses, at once and with an error the agent reads, when the report has a button, an answer field or a secret field, when some of its media can't be taken, or when the session has another report waiting. Nothing is sent then, and the agent sends it again without the flag. Reason: Claude Code reads the command's output only when it ends, so a notice beside a report that was sent anyway would come after the user's reply
- The flag is kept with the report and goes when the report goes, so nothing builds up over months of use
- "Started on something new" (F5) is counted from when the report was sent. The rest of the turn that sent it, such as the line announcing it, isn't something new, and neither is the waiting itself: Codex waits inside its turn and writes to its transcript every 30 s, so a write alone can't be the sign there
- The checks of #80 against closing a wrong pane stay as they are, except two points. The second is only the time of a Codex pane's last input, which going from the pane to the report window changes: when nothing else differs, the press looks once more, after a wait, instead of failing on the user's first press ("The press"). The first: a session that waits only on this report counts as stopped. Today's checks refuse it (Claude Code is taken only when its status is `idle`; a Codex conversation on a shared server only when its title shows no busy mark). Any other work, such as another background command, still refuses. What a waiting session's status and title show has to be looked at on the real thing before the detailed design settles how to tell
- Right before closing, the app itself checks everything again: the flag, nothing new started, nothing written, no other report waiting, the pane
- The report ends only once the pane is seen to be gone, by a way that doesn't need the waiting command, which goes with the pane. Today's close doesn't look at whether Ghostty closed the pane (it may ask the user first), so that has to be added
- `SKILL.md` tells the agent, in agent-neutral terms, when to use the flag (F1, F8, F9), and that the session may be closed without the command printing a reply
- The concierge's line for the report is unchanged
- The words are in every locale and are checked by `user-reviewer` before the user sees them. The choice the user saw said 「読んだので閉じる」; the read button already says 「読んだと伝えて閉じる」, so the new one has to name the session. 「読んだと伝えて閉じる」 beside 「読んだので、セッションを閉じる」 left open what the first one closes (both reviewers), so in a report with the flag they are 「読んだと伝えて、報告だけ閉じる」 and 「報告とセッションを閉じる」 (the parent's decision); without the flag the read button keeps its words

## Detailed design

Claude's own decisions; may be changed.

### Checked before designing

The two points the basic design left open, checked against real transcripts and by running a subagent (Claude Code 2.1.335; Codex rollouts of codex-cli 0.164.0):
- **Claude Code wakes after the press, about a second later.** A session that ran `send` with `run_in_background` ended its turn (`system` / `turn_duration`) and was idle for minutes. When the user sent the report, the `<task-notification>` came as a `user` line with `origin.kind: "task-notification"` and no `queueTranscriptOnly` about a second later, and the session read the output and went on. So the line that wakes it is a write after the press that makes the bird working (it isn't one of `isOutsideTurnLine`'s). Between the press and that line the bird can still show the turn before as done: "working, then not" can't be read from the state the page sees at the press. It is read from the time of the session's last write (`lastSaidAt`: the lines that only end a turn aside) being after the press, which needs no poll to fall inside the working spell (the page polls every 3 s, `POLL_MS` in `App.tsx`, and a fast turn can start and end between two polls)
- **Codex stays working while it waits and after the press, until its turn ends.** In a Codex rollout the waiting `send` shows as `custom_tool_call` / `function_call` lines (kind `tool_use`), and there are gaps of 10 to 15 s between lines in the middle of a turn. The 6-second rule doesn't make those done: `deriveState` keeps `tool_use`, `tool_result` and `user` tails working however long they are quiet, and only `event_msg` / `task_complete` (kind `assistant_text`) or `turn_aborted` (kind `closed`) makes a Codex bird done or dozing. Over the last 400 rollouts, 3,283 `task_started`, 3,272 `task_complete` and 10 `turn_aborted`. So in Codex "not working after a write after the press" is the turn's end
- **A Claude Code chick that has handed back is woken by its background `send`, but can't hand back again.** A subagent ran `sleep 20` with `run_in_background` and handed back at once (`SubagentHandback`). When the sleep ended, the chick's transcript got a `task-notification` line, the chick ran again, and its second `SubagentHandback` was refused ("Nothing was sent: an earlier report of yours was already delivered"); the parent got a second task notification saying the chick finished, without the chick's text, telling it to ask the chick with `SendMessage`. So a chick that sent a report and finished does get the reply JSON, but can pass the request up only by `SendMessage` to `main` (the background subagent's address for its parent), not in its result. A chick still running (it hasn't handed back) gives it in its result as usual. A chick whose process is gone took its `send` with it: the report is withdrawn and has no button (C1), so nothing is asked
- **A Codex child** has its own `CODEX_THREAD_ID` (a report from it carries the child's thread id; its rollout's `session_meta` gives `parent_thread_id`, read already as `parentThreadId` in `codex-transcript.ts`). It waits on `send` in the foreground, so it is in its turn at the press and puts the request in its last message. Not checked: whether a Codex parent whose turn has ended is woken by a child's last message. It isn't needed for C5: if the parent never works, the line ends as "no answer" (below), so the user isn't left waiting. Checked in the real-session pass (C11), with the parent's agreement

### Pieces

- `src-tauri/report-send/src/main.rs`: `send --closable` and `send --not-closable <reason>` (the answer)
- `src-tauri/src/close_requests.rs` (new, every build): the request files, taking answers in, the Tauri commands, the `close-requests-changed` event
- `src-tauri/src/reports.rs`: `send` writes the request when the result has `closeRequest: true`; the folder listing hands answer folders to `close_requests.rs`. `report_handover.rs`: takes answer folders in from the handover folder
- Page: `src/lib/close-requests.ts` (pure: the next state from a session, the lines, cutting the reason), `src/lib/sessions-for-reports.ts` (the birds as sessions, shared with the reports), `src/perch/use-close-requests.ts` (the steps, which answers to tell of; reading them aloud is `src/perch/use-report-host.ts`; the list from Rust through `use-app-list.ts`, as the reports'), `src/perch/report-lines.tsx` (the lines beside the report lines), `src/perch/report-app.tsx` (the button)
- `skills/tomarigi-report/SKILL.md`: what to do on `closeRequest`
- `public/_locales/*/messages.json`: the button, its hint, the four lines

### The button

- In the report window's footer, beside "Send to AI" (`reportSend`), a second button `reportCloseRequest` 「終了リクエスト」 with a hint (`reportCloseRequestHint`, shown as the send button's hint is) saying it sends what is written and asks the session whether it can be closed. Enabled with nothing written (unlike "Send to AI", which needs writing or sends nothing); disabled with the rest while the window is ending, and absent on a withdrawn report
- Press → `sentResult(...)` as for "Send to AI", plus `closeRequest: true`, through the same `reports_send`. The outcomes are the same: `withdrawn` shows the agent no longer waits and asks nothing (C1); `failed` lets the user press again
- `reports_send` accepts `closeRequest` only as `true` (anything else is dropped from the result), and only with `status: "sent"`

### The reply JSON

`{ "status": "sent", "closeRequest": true, "title", "file", "comments": [...], "note": "", ... }`: `comments` may be `[]` and `note` `""`. `closed` and `replaced` never carry it.

The command adds two things to such a reply (`with_next` in `report-send`; #82: a Claude Code session, its conversation summarized before, twice got an empty close request, didn't open the output, and ended its turn saying there were no comments):
- `next`: what to do now, with the two answer commands, so the output alone is enough when the skill's text is no longer in the conversation. For every agent
- In Claude Code, exit code 10 instead of 0. The notice Claude Code gives a session when a background command ends has the exit code and the output file's path, not the output, so with 0 a close request looks the same as a reply with nothing in it. Codex keeps 0: it waits on the command and reads the output itself
- Not done: waking the session again after it has ended its turn without answering. The command has ended by then, and what could still reach the session is a hook in every user's sessions or a tool that stops after 30 minutes (Claude's decision). The line turns "no answer" (C5), as before

### The answer command

`<skill folder>/send --closable` and `<skill folder>/send --not-closable "<reason>"`:
1. The agent and session as for a report (`CLAUDE_CODE_SESSION_ID`, `CODEX_THREAD_ID`, `agent_of`); neither → `no-session`
2. The app is up (`handler.json`, `app_is_up`), else `not-running`
3. `--not-closable` needs a reason that isn't blank (else `usage`); it is kept to 2,000 characters (the full reason belongs in the conversation)
4. Writes a folder `<new id>/` with only `answer.json` `{ v: 1, agent, sessionId, closable, reason?, at }` (0600, `.tmp` then rename) in the reports folder, or in a handover folder when that can't be written (Codex's sandbox), failing as a report does (`sandboxed`, `cant-write`). Using a report id for the folder lets the handover folder's checks (which delete anything not named like a report's folder) take it in unchanged
5. Prints `{"status":"answered"}` and exits 0 at once; nothing waits. The app takes it in within a second (the folder listing runs every 1 s). An answer the app drops (no request standing, C7a) still prints `answered`: the command can't wait for the app's decision without making every answer slow, and the conversation has the full answer anyway

### What is kept

`<app dir>/close-requests/<agent>-<session id>.json` (`dir_for` of the build's identifier, beside `reports/`), 0700 folder, 0600 file, written to `.tmp` and renamed, keyed by the report's session:
```json
{ "v": 1, "agent": "claude", "sessionId": "<the report's session>", "decider": "<the session that answers>",
  "reportId": "…", "requestedAt": 0, "state": "checking", "reason": "…", "sentAt": 0, "answeredAt": 0, "idleAt": 0 }
```
- `state`: `checking | closable | not-yet | no-answer`. `decider`: the session id the answer must come from; the report's session for a Claude Code report (a chick shares its parent's id), the parent thread for a Codex child, set by the page (below). `idleAt`: when the page first saw the session not working after the answer (C7)
- Written by Rust only: at the press (`state: "checking"`, `decider` = the report's session; replaces the session's file, C7), when an answer is taken in, and on the page's commands. Deleted when its line goes, and at start for sessions the page says have no bird (`close_requests_prune`, called once with the live sessions after the first full scan, `sessionsRead`)
- Rust emits `close-requests-changed` with the list on every change, and `close_requests_list` gives it. The page doesn't rely on the event alone: it reads the list again every 3 s (`followAppList` in `src/lib/app-list.ts`, the reports' list and the shown report's withdrawal too), so an event that doesn't arrive costs seconds, not the answer
  - Why: in a page open for a day and a half, the answers were taken in and kept as `closable`, but no line showed, `reports-changed` still arrived, and no request was marked idle or removed. The page's listener for this one event was gone. The likely cause, found by elimination and not seen directly: Tauri 2.12's page script keeps listeners and `invoke` replies in one map under random 32-bit ids without checking that an id is free, so a reply can replace and delete a listener, and the session scan makes many calls every 3 s
  - Every listener can be lost this way, so `listenHere` and `listenAll` register again every 5 minutes (`keepListening` in `src/lib/keep-listening.ts`). Not more often: Tauri keeps a small entry in the page for each registration, also after it is taken back

### Taking an answer in

For each answer folder (in the reports folder, or taken in from the handover folder): read `answer.json` (at most 10 KB, `answer::MAX_BYTES`: a reason of 2,000 characters of up to 4 bytes, and the rest; opened as `meta.json` is, by `report_handover::read_text`, which follows no link and doesn't block on a FIFO; checked like `meta.json`: `v`, `agent`, a plain `sessionId` (`report_core::plain_session_id`: letters, digits, `-`, `_`, at most 128, the rule a report's session id is held to), boolean `closable`, `reason` a string when `closable` is false), delete the folder, then find the request with the same agent whose `decider` is the answer's session. None → dropped and logged (`[close-requests] answer <id> from <agent> <session>: dropped: no request stands`). Found → `state` `closable` or `not-yet` with `reason`, `sentAt` = the command timestamp capped at receipt, `answeredAt` = now, `idleAt` cleared. A second answer replaces the first. A broken answer folder is deleted and logged. The reason's control characters are made spaces, by the command and again here (a NUL would cut the page's line, which marks the name inside it with one), and a reason with nothing else is refused.

Each read and write of the request files (the page's commands, an answer taken in, the press, the prune at start) holds one lock (`locked` in `close_requests.rs`): they run on different threads, and each reads a request and writes it back, so without it a stale idle mark could overwrite an answer, and the prune could remove a write's `.tmp` before its rename.

Who can answer (from the commit's security review): the reports folder is the user's own (0700), so an answer there is from one of the user's processes, as a report is. A handover folder is one Codex's sandbox can write, so an answer that came through one lands only on a Codex request: a sandboxed process can't answer for a Claude Code session (`from_where_it_can_come`). The answer itself does not close a pane. The user must press the separate button, and the process and pane are resolved independently from the watched session. A shared Codex app-server owns the report command but has no terminal of its own. Its process tree and locks cannot identify which client is reading the thread (see “Removing birds of ended sessions”).

### The steps the page takes

`useCloseRequests(mock, host)` in `App` (the host: docs/design/reports-app.md "The border on the page"), on every poll, for each request, with the decider's bird (`sessionIdOfViewId` / `codexThreadIdOf`, not a chick) and, for a chick's report, the chick's bird. `closeRequestStep(request, sessions, now, parentOf)` in `close-requests.ts` (pure) gives what to change, and the page calls the matching command:
- **Decider of a Codex child** (C8): a Codex child (spawn_agent) has no bird: the scan skips rollouts whose `thread_source` isn't `user` (`agents.ts`). As it skips one, it remembers the child's `parentThreadId` from its `session_meta` (`rememberCodexParent` in `codex-rollout.ts`, at most 500, the oldest forgotten first). When `decider` is still the report's session and the scan knows its parent, `close_requests_set_decider(agent, sessionId, parent)`. Rust deletes any other request with the same decider (one line per session, C7). Done on the first poll that sees the request (the child still has to read the JSON and end its turn, so the parent's answer comes after)
- **No answer** (C5): `state` is `checking`, the decider's bird (or, for a chick's report, the chick's) has written after the press (`saidAt > requestedAt`, "Starts working again" below), neither is working, and the newest write of the two is at least `NO_ANSWER_QUIET_MS` (10 s) old → `close_requests_no_answer`. A deciding session that hasn't written at all `NO_WAKE_MS` (5 min) after the press was never reached (a Codex child's parent whose turn had ended, say) → no answer too, rather than checking for ever. In building, only the deciding session's bird is read: a Claude Code chick's parent is woken when the chick finishes (the second task notification in "Checked"), and a Codex child has no bird. The 10 s cover a Claude Code turn that ended just before the notification started the next one (a session working at the press), and a parent woken a moment after its chick ends. It stays `checking` while a write after the press hasn't come (the session hasn't woken yet), so the line can't turn "no answer" before the session had the chance. A `no-answer` taking an answer later turns into that answer (C7a: the request still stands)
- **Starts working again** (C7): use the time the agent wrote its answer and the decider's latest turn start, including a turn already finished before the first idle poll. After idle, a newer conversation event also invalidates the answer. Use the event timestamp from the scan so a later render cannot move it forward. Ignore metadata writes and the answering turn's final reply. The lines Claude Code writes when a turn is over (`stop_hook_summary`, `turn_duration`) come only after the Stop hooks: with hooks that took 8 s they came after the first idle poll, and the answer's line went a few seconds after it appeared, so the last write is taken without them (`lastSaidAt` in `src/lib/transcript.ts`; seen on the real app while checking #82).

### Closing one pane (#80), detailed design and checks

Check panes independently. A poll that arrives during a check shares that check. Discard results for retired candidates. Track a press by the exact request across both views. On success remove the matching stored request without waiting for the bird to disappear. Until it leaves the list, retry only the removal on subsequent polls. A replacement answer remains independent.

| User action or condition | Implementation and check |
| --- | --- |
| Resume before or after the first idle poll | Hide the stale line immediately and remove the matching request. Test running and finished turns, automatic wakes and the answering turn itself. |
| Read a positive answer in the Garden or Concierge | Keep the jump link and put a separate button beside it only for a stopped decider with a verified pane. Test missing, ambiguous, working and negative cases. |
| Press the button | Rust checks the stored request, report, decider, answer time and idle state again. Match the scanned transcript revision on disk and resolve the live process, tty, owning app and stable pane ID again. Reject any mismatch, including a changed transcript during lookup. Test stale answers and changed targets without closing live panes. |
| Identify a pane on macOS | Accept a unique live Claude session, a dedicated Codex lock holder or a verified Codex terminal connected to a shared server. A shared lock identifies the server. Verify the terminal independently, including its current conversation, and refuse ambiguous or changed targets. Address Ghostty by process and terminal ID (GhstClos). Never use focus, position or a tab/window command. |
| Other terminals | tmux can target a pane by server and pane ID. WezTerm's kill-pane needs a specific server as pane IDs can repeat across instances. Keep jump behavior when the server or pane cannot be pinned. |

The macOS integration tests in `focus/close.rs` are opt-in. Run `cargo test --lib closes_only_the_verified_tmux_pane -- --ignored` in `src-tauri` for a private tmux server with two short-lived panes. For Ghostty, use **only a disposable pane ready to be closed**. Give `cargo test --lib closes_the_named_ghostty_test_pane -- --ignored --nocapture` the line `close-test-pane PID /dev/ttysNNN TERMINAL-ID` on stdin. Check Ghostty's pane list afterwards, since the terminal can ask for confirmation. Both tests exercise the same resolver and close operation as the app. They start after the session and answer checks.

### Shared Codex terminals in Ghostty (#80)

| Requirement | Resolution and regression checks |
| --- | --- |
| Offer the action for the answering conversation (C5, C8) | Pass the decider's jump PID as a hint. Require a shared lock for that thread, a live Codex TUI distinct from the server, and an exact match between its working directory and the thread's directory. Read the active thread's name and rollout path from Codex's read-only state database. Reject a different rollout or another active thread with the same name in the same directory. |
| Distinguish conversations on the same server | Match the full conversation name and directory basename in Ghostty's terminal name on the candidate tty. Check for duplicate titles including busy variants. Reject unknown formats, busy indicators and ambiguous matches. Keep the jump action independent. |
| Guard against new input and target changes (C7) | Capture tty access time at lookup and compare again on press. Terminal events can also change this time, so the next poll may offer a fresh target if the conversation remains idle. Repeat the live checks and compare the lock holder, title, PID, start time, tty, owner and terminal ID. Recheck the title, tty access time and transcript before sending the command. These observations cannot lock the terminal against concurrent input. |
| Preserve existing targets | Apply the same checks when a dedicated Codex process holds additional locks, using its own PID. Single-lock dedicated processes retain their existing path. Never use a guessed PID to close a tmux pane. |

For a read-only check on macOS, run `cargo test --lib verifies_codex_pane_without_closing -- --ignored --nocapture` in `src-tauri`. Provide a single JSON line with `root` (Codex home), `thread`, `pid` (TUI) and `path` (rollout). The test creates a request, positive answer and idle mark in a temporary directory, then calls the production lookup twice without a close command.

### Removing a request

- **Closed** (C7): the decider has no bird (removed: "Removing birds of sessions that ended") for two polls in a row → `close_requests_remove`. Two polls, so a bird missing from one scan doesn't take the line. Counted once per scan of the sessions (not per render: the sessions also change when a turn's judgement comes), for a request whose decider's bird this run has seen, or whose decider's transcript is in a watched folder (`missingRemoves`). A watched session with no bird has no process the app can find, so there is nothing left to close: this covers a session that had already ended at the press, a press after the page was reloaded, and a Codex thread the shared app-server keeps running after its TUI exited (issue #62: the user closed the pane, another session's message then started a turn in the app-server, and the thread answered a request; before, its line stayed until the app restarted)
  - Whether the transcript is watched (`scanState.watchedDeciders`, filled by the scan for the deciders the page asks about, `scanState.askedDeciders`, set by `useCloseRequests` on every poll through `use-report-host.ts`): Claude Code, a transcript `<sessionId>.jsonl` the scan listed in a watched `projects` folder (the listing reads every transcript's name already, `knownTranscriptIds`); Codex, a rollout of the thread in a watched Codex folder (`findCodexRollout`, cached per thread) whose `thread_source` is `user` or absent. A Codex child's rollout is not counted: its parent's thread id is remembered from it (`rememberCodexParent`), and the next poll moves the decider to the parent ("Decider of a Codex child")
  - Transcripts that are watched but never get a bird (a Claude Code `claude -p`, a side chat of the Claude desktop app, a session that moved to another one) count as closed the same way: none has a pane to close (Claude's decision)
- A request the page can't place (no bird, and the decider's transcript is in no watched folder: a report from a session that isn't watched) is shown named by the report's folder (`cwd`'s last part, as a report line) and never turns "no answer" by itself; it goes with the next press or when the page loads again (a restart or a reload) and prunes it. The app can't see such a session's process, so it can't tell when it is closed

### The lines

- `closeRequestLines(requests, birds)`: one line per request, closable first, then not yet, no answer and checking, the newest (answer, or press while checking) first within each, so a session the user can close now isn't left under the Garden's 「ほか N 件」 (the parent's decision after the real window's review). Named by the decider's bird name (`project`, as report lines are named), or with no bird the last part of the report's `cwd` (kept in the request file)
- Words (`scripts/locales/close-requests.mjs`): `closeRequestChecking` 「<name> が閉じてよいか確かめています。答えはこの行に出ます」 (without the second sentence the user couldn't tell to wait, nor where the answer comes), `closeRequestClosableLink` 「<name> は閉じて大丈夫です。押すとそのペインに移ります」 on a line that is a link, `closeRequestClosable` 「<name> は閉じて大丈夫です。ペインから閉じてください」 on one that isn't and in the readout (the bare 「…閉じて大丈夫です」 gave no next step, and the click going to the pane wasn't known; one sentence for both would promise a click on a line that has none), `closeRequestNotYet` 「<name> はまだ閉じられません。残っているのは、<reason>。詳しい答えはペインにあります」 (a bare list after 「ません。」 read as a list, not as the reason; the reason ends with a full stop rather than 「です」 so a cut reason still reads, and `cutReason` drops a full stop the session put at its end; before, the full-width colon of 「…ません：<reason>」 broke in the middle of the bubble's line), `closeRequestNoAnswer` 「<name> から、閉じてよいかの返事がまだありません」 (the version with 「ペインを開いて確かめてください」 read as brushing the user off; the line's click goes to the pane anyway)
- The button: `reportCloseRequest` 「終了リクエスト」 / "Ask to close". Its line in the window, `reportCloseRequestHint` 「『終了リクエスト』は、書いた内容を送り、このセッションを閉じてよいかを AI に聞きます」 (what may be closed, in the words of 「このセッションを開く」 at the top, and whom it asks, in the words of the button beside it: user-reviewer), the same however many reports are left, always shown, below "Attach" and right above the two buttons, without a heading (a bold 「終了リクエスト」 above it looked like a button). Not a tooltip: someone who doesn't hover can't tell what pressing it does. It had a second sentence (the window closes, and the answer shows in the concierge's bubble): 4 to 5 lines in the side list, words the reader doesn't know yet, and a length that moved the note with the number of reports (UI check and user-reviewer). What ending does to the window is the line on sending's, and the concierge says where the answer comes as soon as the button is pressed (`closeRequestChecking`) (Claude's own decision). When the window stays with the next report, its notice says the question was asked too, and in Japanese that the answer shows in the concierge (`reportListAskedToClose`), not only that the report was sent (user-reviewer). The two buttons are one unit (`report-send-buttons`), so a narrow column never wraps the close request away from "Send to AI" (in the real window it had gone onto the row of "Attach"; the user: 「終了リクエストはAIにおくる、のよこにおくといってなかったか？」)
- `SKILL.md` asks for the reason as short noun phrases of only what is left, most important first, in the user's language; what would make it closable goes in the conversation
- The reason: whitespace runs made one space, cut to 80 graphemes with 「…」 when longer, a space right before the cut dropped (`graphemes` and `cutAt` in `clamp-text.ts`, as the concierge's lines)
- Placed with the report lines in `report-lines.tsx`, close request lines first (in the order above) then report lines (newest first), in the Garden's bubble and the Concierge tab, sharing the Garden limit of 3 and 「ほか N 件」. The icon is `MdLogout` (14px, hung as the report line's), the line drawn through `PhraseAround` as the report line's
- Click on the link: jumps to the decider's pane, the same `onFocus(viewId)` / `canFocus` the bird's click uses (`focusProps` in `src/perch/focus.ts`), with `stopPropagation`. A line whose bird can't be jumped to (no bird, or `canFocus` false) is shown without a link and does nothing on click
- Readout (C6): when a request first seen by this run turns `closable`, `not-yet` or `no-answer` with the change under 60 s old, its line is read once through the concierge's readout queue when "Read aloud" is on (checking isn't read: the user just pressed). The words are `closeRequestSpeech` in `src/lib/report-readout.ts`: the session's reason cleaned by `sanitizeSnippetForSpeech` (backquotes, emphasis, a closing 「…」 and a word cut by it) and the name by `sanitizeProjectForSpeech`, as every other text read aloud
- Not in the concierge's prompt or the plugins' hook

### `SKILL.md`

A section "When the reply has `closeRequest`", agent-neutral:
1. Answer the comments and the note first, as for any reply
2. Decide whether this session can be closed now (C2's list: work in progress, background work it started, sub-sessions it started, results not saved, open questions to the user, promises to another session, its own uncommitted or unpushed work)
3. Do the preparations that can be undone and need no decision (C3's list). Never what can't be undone, what is the user's or another session's, or what needs the user's say: each is a reason it can't be closed yet
4. Run `send --closable`, or `send --not-closable "<short reason>"`, in the foreground (it returns at once), in the same way as sending (Codex: as "Send it" says for the sandbox)
5. Then write the full answer in the conversation: what it did, and each reason with what would make it closable. When the command fails, say in one line that the app didn't get the answer (C9)
- In the sending section, for Claude Code: read the JSON at every notice that `send` ended, before saying anything about the reply, never a summary from elsewhere in its place; exit code 10 is a close request, not a failure (#82)
- A subagent that gets `closeRequest`: it doesn't decide; it tells the session it belongs to that the user asked whether that session can be closed, with the comments: in its result while it is still running, or with `SendMessage` to `main` (Claude Code) when it has already handed back. That session then does steps 2 to 5 (C8)

### Where each requirement is met

| Requirement or basic design | Where |
|---|---|
| C1 button beside "Send to AI", pressable empty, comments go with it; none when withdrawn | "The button"; `report-app.tsx` |
| C2 the session decides | `SKILL.md` step 2 |
| C3 preparations that can be undone, never the rest | `SKILL.md` step 3 |
| C4 answer in the conversation and to the app | `SKILL.md` steps 4 and 5; "The answer command" |
| C5 four lines, click to the pane, both views, every build | "The lines"; "The steps" (no answer) |
| C6 read aloud once | "The lines", readout |
| C7 line goes when closed or working again; a new press replaces | "The steps" (starts working again, closed); "What is kept" (keyed per session, replaced at the press) |
| C7a latest answer counts; none without a request | "Taking an answer in" |
| C8 a chick's request is its session's | "Checked" (chicks); `SKILL.md` subagent paragraph; `decider` |
| C9 the app didn't get it | `SKILL.md` step 5; the command's errors |
| C10 Claude Code and Codex, every platform | the answer goes the report's way (reports folder or handover folder, same session variables) |
| C11 pass | "Tests" and the real-session pass |
| Reply JSON `closeRequest: true` | "The reply JSON"; `reports_send` |
| `send --closable` / `--not-closable` | "The answer command" |
| `SKILL.md` text | "`SKILL.md`" |
| 80 characters with 「…」 | "The lines" |
| With the report lines, limit 3, own icon | "The lines" |
| One small file per session, pruned at start | "What is kept" |
| No answer / working again from the bird's state | "Checked"; "The steps" |
| Chick hands up | "Checked"; `SKILL.md` |
| Not in advice or plugins | "The lines" |
| `user-reviewer` reads the words | "The lines"; done before showing the user |

### Tests

- Rust (`close_requests.rs`): the press writes the file and replaces the session's; an answer with a request sets the state, a second replaces it, one without a request is dropped; a broken `answer.json` is deleted; `set_decider` removes another request with the same decider; prune keeps only the live sessions; the handover take-in takes an answer folder
- `report-send`: argument parsing (`--closable`, `--not-closable` without a reason is `usage`), the answer folder's contents; `tests/reports-send.test.ts` runs `send --closable` against a written `handler.json` and reads the folder, and a close request's reply ends with exit code 10 and `next` in Claude Code, 0 in Codex
- Page (`tests/close-requests.test.ts`): `closeRequestStep` for Claude Code (idle at the press, then a write after the press, then quiet 10 s → no answer; still checking with no write after the press; working at the press, a turn end then a new turn within 10 s → still checking), Codex (working throughout, task_complete → no answer after 10 s), answered then idle then working → removed, answered within a turn → kept, decider gone two polls → removed, Codex child → set decider; `missingRemoves`: a decider never seen but watched → removed after two polls, one neither seen nor watched → kept, one missing on a single poll → kept; the scan's `watchedDeciders` for a Claude Code transcript, a Codex user thread and a Codex child (not watched, parent remembered); `closeRequestLines` order, names, the 80-character cut, the shared limit with report lines
- `report-app`: the button is there and enabled with nothing written, absent when withdrawn, and sends `closeRequest: true` (mock)
- Mock: `?mock=1&reports=2&closeRequests=1&focusable` seeds one request in each state from the last birds (`mockCloseRequests`); `focusable` makes the lines links that log `[mock] focus <id>`
- Screens: `dev:web` mock with each of the four lines and a report line, Garden and Concierge tab; a dev run pressing the button on a report from a Claude Code session; shots in `/tmp/tomarigi-desktop/`

### Reports from a session that can already be closed

Detailed design of "Reports from a session that can already be closed" (F1 to F11). Claude's own decisions, unless said otherwise.

#### Checked before designing such a report

Claude Code 2.1.358, codex-cli 0.179.0, Ghostty 1.4.0 and tmux on macOS, with `tools/waiting-state-probe.ts` (real sessions in throwaway panes, the debug report command writing into a folder of the tool's own). None of these formats is a public one: a version that shows something else must end in "no press" ("Which state a report has"), never in a wrong press.

Claude Code:
- While only `send` waits, `sessions/<pid>.json` has `status: "shell"`. It is `busy` while a turn or a background subagent runs. With a second background command or a `Monitor` beside `send` it is `shell` too, so the status alone doesn't tell
- Every background command and `Monitor` is a direct child of the `claude` process whose command line sources `…/shell-snapshots/…`. MCP servers, `caffeinate` and hooks' helpers are direct children without it. `Monitor` has no file in the session's `tasks` folder, so open output files can't tell it; the child processes can
- A pending `CronCreate` shows in neither. The page already keeps scheduled wakes from the transcript (`wakeCache`)
- A `send` run by a subagent that has handed back looks the same as the session's own: the same status, the same processes, the same names of environment variables (so the command can't tell either). What differs is where its background task is recorded: `send`'s standard output is `…/tasks/<task id>.output`, and the line with `"backgroundTaskId":"<task id>"` is in the session's own transcript or in the subagent's file

Codex:
- While it waits, the terminal's title is a braille spinner character, a space, and the title it has when idle (`⠼ <name> | <folder>`), the same with a process of its own and on a shared app-server
- The rollout gets a developer message `<command_sessions>running 58938 88343 (in use) | exited; poll to collect 41</command_sessions>` each time the set changes: the running commands are the numbers before the first `|`. A long list is cut and ends in `| 1 omitted`: what was left out may be running, so it counts as several. Waiting shows as calls to `wait`, `write_stdin`, or `exec` whose script calls only `tools.write_stdin`
- A child agent holds a lock of its own on the same process and has a row in `state_5.sqlite`'s `thread_spawn_edges` (its `status` stays `open` after the child ends). Whether it runs is in its rollout: the last of `task_started`, `task_complete` and `turn_aborted`
- When `AGENTS.md` changes on disk, Codex writes the new text into the rollout as a `user` message starting with `# AGENTS.md instructions`. The transcript reader takes it for the user's input, which would end the session's word here (F5) and takes a close request's line away (C7) as well. Fixed in the shared reader (`isMachineContext`)

Closing:
- Ghostty 1.4.0 with its default `confirm-close-surface = true` closed a pane at once, without asking, when told to by its `close` command, both with a plain program and with Claude Code running in it. The terminal's id was gone from the list within half a second. Another version or setting may ask, so the design doesn't count on it
- The process lives on for a while after its pane, from under 13 s to several minutes, with Claude Code and with Codex. Ghostty still holds the closed pane's terminal then (its `/dev/ptmx` stays open), so the process isn't told that the terminal went; the Codex looked at had got its reply and ended its turn. What makes Ghostty let go isn't known; two panes closed with ⌘W were let go within 10 s. So the pane being gone is read from the terminal's list, not from the process
- As it exits, Claude Code stops its background commands and writes the notice of it (`queue-operation` lines, `<status>killed</status>`), with no turn after. Counted as a write, it made a report whose session was ended by hand `moved-on`, so the transcript reader leaves it out (`isStoppedNoticeLine`)
- **The first press on a Codex report can be refused.** Codex has its terminal report focus, so leaving its pane for the report window sends it input, which changes the tty's access time that #80 compares. A press that also takes the focus from that pane comes before the next look, and failed with the pane left open; the second press, once a look had passed, closed it. So the press looks again ("The press", step 1)
- Codex starts a shared app-server by itself (`daemon_auto_start`), so a plain `codex` is a conversation on a shared server; `--no-daemon` gives a process of its own
- Claude Code's `send` ends with it. **Codex's `send` outlives the pane**: with a process of its own it is left without a parent, and on a shared app-server the turn goes on polling too. Neither ends until it is answered
- On a shared app-server, answered with the reply below once its terminal was closed, the conversation wrote one line and ended its turn 2 s later, with no command run (one run)

#### The command and the reply

- `report_core::answer::from_args`: `--closable` alone stays the answer (C4). `--closable <path>` or `<path> --closable`, exactly two arguments, is a report with the flag; more is `usage`
- Refused before anything is copied, exit 1, `reason: "not-closable"`, with a `message` saying why and to send it again without `--closable`:
  - the Markdown has a `:button[…]`, `:input[…]` or `:secret[…]` outside code. Buttons and answer fields are read today only by the page (`report-buttons.ts`), but report-core's `secret_marker` already recognizes them to leave them out: `secret_marker::asks` tells, checked with the page's reader on one table (`tests/fixtures/reports/asks.json`)
  - another report of the same agent and session waits: a folder in the reports folder with `meta.json`, no `result.json` and another `realSource`, whose waiter is alive or can't be seen (Codex's sandbox). The same file sent again replaces the older one (R10) and isn't counted
- After the files are taken: with anything in `not_taken` the folder is deleted and the same error is given, naming the files. `http(s)` media isn't in `not_taken`, as the user fetches it from the window; it doesn't refuse
- `meta.json` gets `"closable": true`. It goes with the folder, so nothing builds up. An app that doesn't know it shows an ordinary report
- The reply after the session was closed (needed only where `send` outlives the pane): `{"status":"sent","read":true,"sessionClosed":true,"comments":[],"note":"",…}`. `sessionClosed` is written by the app only (`reports_send` drops it from what the page sends). `read` is there only after the press: a session closed by hand or ended by itself says nothing about its report, so its reply has no `read`. The command adds `next`, as for a close request: the user read the report and closed this session's pane (without `read`, that the pane was closed while the report waited), nobody reads the conversation any more, start nothing, run no command, send no report, and end the turn with one short line. The exit code is 0

#### Which state a report has

`ReportEntry` gets `closable`, left out for a report without the flag and for a subagent's (F9). It is set in Rust only (new `src-tauri/src/report_closable.rs`) and goes to both windows with the list:

| `closable` | When | The window |
|---|---|---|
| left out | no flag; a subagent sent it; another report from the session was already waiting when it came (F8); for the first 30 s at most, before who sent it is known (a session as new as its report has no bird yet) | an ordinary report |
| `checking` | the session is still in the turn that sent it, or something else still runs, for at most 60 s after the send | says it can be closed; the press is there, disabled, with the reason |
| `ready` | the session waits only on this report and its pane is found | the press |
| `permission-ask`, `permission-refused` | as `ready`, but macOS hasn't let the app control the terminal | says so, with the button that asks or opens System Settings |
| `by-hand` | the pane can't be closed or told for certain; something else still runs after 60 s; anything read isn't in the form above | says to close it from its pane (F6) |
| `moved-on` | the session has started on something new | says so and points to the close request button (F5) |

Every 3 s (`WAITER_EVERY_MS`), for each waiting report with the flag, on a thread of its own, one look at a time, so that a terminal that doesn't answer never holds up the reports loop:

1. **Who sent it** (F9), once. Claude Code: the waiting command's standard output (`lsof -a -d 1 -p <pid>`; `/proc/<pid>/fd/1` on Linux) names the task id; found in the session's own transcript, the session sent it; found in `subagents/*.jsonl`, or `chickFile` is set, a subagent did. Codex: a thread that is a child in `thread_spawn_edges`, or in the page's `codexParentOf`, is a subagent. Neither found after 30 s → `by-hand`, never a press
2. **Something new** (F5). The page sends when the session last started on something, by the function C7 uses too (`startedAgainAt` in `sessions-for-reports.ts`): the latest of its last input (`inputAt`), the last message typed (`typedMessages`, one typed in the middle of a turn too), `turnFrom`, and the start of its latest turn whoever started it (`turnAt`: `turnSendsCache`, from the whole-transcript read, so a turn that began and ended between two polls counts). After `sentAt` → `moved-on`. `inputAt` alone misses a message from another session, which Claude Code writes as a meta line; `turnAt` has it, a finished background task's notice and a scheduled wake. C7 gets `turnAt` with it. As C7 does after the first idle poll, in Claude Code anything the session says (`saidAt`) after it was first seen waiting counts too: a notice Claude Code writes as a meta line of its own (`turnOrigin: "system"`, a session it watched went idle) starts a turn none of those times has. When it was first seen waiting is kept in the report's folder too (`waited`), so that a restart in between doesn't hide such a turn. Also when another report comes from the session later (F8). Kept as an empty file `moved-on` in the report's folder, so it holds over a restart and after that later report is handled. What the session does in the rest of the turn that sent the report, and Codex's waiting, start no turn, so they never set this
3. **Waiting only on this report**
   - Claude Code: status `shell`, exactly one direct child that sources a shell snapshot, that child is an ancestor of the waiting command, and no scheduled wake is pending on the page (`pendingWakeOf`)
   - Codex: from the rollout's lines since `sentAt` (the last 4 MB): no `task_complete` or `turn_aborted`; the last `<command_sessions>` lists one running command; the last call is one that only waits, or the one that ran this `send`; and no child whose rollout's last turn event is `task_started`
   - Anything else: `checking`, and `by-hand` past 60 s. It turns `ready` later if the other work ends without a new turn
4. **The pane**: `pane_process` and `focus::close::resolve_process` as #80 uses them, with one change, `waiting: true`: `pane_process` takes Claude Code's `shell` as well as `idle`, and `unique_idle_title` takes the target's title with one braille character and a space in front. Titles of other terminals are checked as before, busy ones too, and so are the process's start (before the send), the tty, the owner, the terminal's id, and, for Codex on a shared server, the tty's access time. A second point is in the press only: a changed access time, and nothing else changed, is looked at again once ("The press", step 1), because leaving a Codex pane for the report window changes it. A close request's call has neither, so #80 is unchanged

The page gives what only it knows for each report (`reports_closable_seen`: root, transcript path and size, jump pid, `startedAgainAt`, whether a wake is pending, the Codex parent). With no bird, or a bird in no watched folder, null is given → `by-hand`. Nothing is given before the first scan of the sessions has ended: until then it is as in the first moments. The page knows which reports to tell of by `flagged` in the entry, which is there whatever the state. A press goes as soon as what the page gives shows new work, without waiting for the next look.

#### The press

`reports_close_session(id)` from the report window, on a worker thread, inside `end_once` (so no send or close of the report runs beside it). It answers `closed`, `notClosed`, or `ended` when a send or close beside it ended the report first:
1. Refused, with nothing done, unless: the state is `ready`; `draft.json` has no writing; no other report of the session waits; steps 2 to 4 above hold when read again now; the transcript hasn't grown since the page read it (Codex: only by lines that wait, as it writes while it waits); and the pane is the very one found before (`expected`, as #80)
   - Refused, it looks again once when the only difference is the time of the terminal's last input (Codex conversations): it finds the pane, waits 1 s and finds it again. The same pane in everything else, with the same time twice, is taken as the `expected` one, and all of step 1 is checked again with it. A time that still moves is someone typing: refused (`settled_after_input`). This checks what waiting for the next look and pressing again does, as every look takes the new time. #80's own press is unchanged
2. Sends the terminal the close, and looks for the terminal's id every 200 ms for up to 5 s. Gone from the list, or the terminal app itself gone, is closed. A list that can't be read isn't
3. Closed: a waiting command still alive gets the reply above, else the folder is deleted. The report leaves the list, and the window shows the next one with a notice, or closes when it was the last (R21)
4. Not closed: nothing is written. The window says the pane didn't close and the report is still here; every button works again (F7). This is also what the user sees after cancelling a terminal's own question about closing

The next report's press comes where the last one's was, so it is held for 1 s after any report ended in the window: pressing twice must not close the session of a report not read yet (both reviewers, on the real window).

While step 2 runs the window says it is closing the pane, and its buttons are disabled as while sending. If the terminal asks and the user agrees after the 5 s, the report stays, as in the next section.

In the permission states the button calls `reports_ask_automation(id)`, which has macOS ask for the terminal app the look found; the next look has the new state. Once the user has refused, macOS doesn't ask again, so it opens System Settings instead (`reports_open_automation_settings`, as R22).

#### When the session ends by itself or by hand

- The session's process is kept with the report once known, with its start time (Claude Code: the nearest process with a terminal above the waiting command; Codex: the process the pane check starts from, as what is above the command on a shared server can be another session's; on a shared server only once the pane check has found the pane by its title). Until then, and where the pane check finds none, as with two conversations of one name on a shared server, the process the bird jumps to is kept, and the session has ended when both that process and the bird are gone: that process alone can be another session's
- Every 3 s, for a report with the flag that isn't `moved-on` and has nothing written: that process gone → the report becomes withdrawn with `sessionClosed: true` in its entry (F6, F7). This covers a pane closed by hand, a session that ended by itself, a close agreed to late, and Codex's `send` that lives on
  - Open in the window, it stays with its text and media, as a withdrawn report does (R9), with the line `reportSessionClosed` in place of `reportWithdrawn`. Closing it asks nothing, as nothing is written
  - With the window closed it leaves the list at once, as a withdrawn report does
  - When it leaves the list, a `send` still alive gets the reply with `sessionClosed` (and no `read`), else the folder is deleted. Not before: the command deletes the folder once answered, and the open report still reads from it
- The waiting command gone while the process is still there: held for 20 s before the report is marked withdrawn, as Claude Code outlives its pane by up to 13 s. Past it the session is alive and stopped waiting (Esc in Codex), and the report is withdrawn as usual
- With something written, or `moved-on`, it is withdrawn as today, so nothing written is lost (R9)
- Not covered: a shared server's terminal closed while Tomarigi isn't running. Its process was never kept, so the report stays until the user ends it, as an ordinary report from there does today

#### The window

- At the top, under the line naming the session (R22) and in the look of the window's notices: `reportClosable`, which names the button that closes the session and where it is, and with something written says that deleting it comes first (`reportClosableWritten`; it doesn't say that sending does, as that is up to the reply); in `checking` that it is about to finish and can be closed then (`reportClosableChecking`); in the permission states where the permission is given (`reportClosablePermission`, `reportClosableRefused`); when it has moved on, `reportClosableMovedOn`, not to close it yet, as the bold heading of a notice, and why (`reportClosableMovedOnDetail`; F2, F5); in `by-hand` that Tomarigi can't close it, and to close it in the terminal (`reportClosableByHand`)
- At the end of the report, in the read button's block (R26): the read button, and beside it `reportCloseSession` (「報告とセッションを閉じる」). In every state of a report with the flag the read button says that it closes only the report (`reportReadKeepSession`, 「読んだと伝えて、報告だけ閉じる」); without the flag it keeps its words. With nothing written, `reportCloseSession` in `ready`, and in the permission states the button that gets the permission, has the window's main look (amber) and the read button the ordinary one, as closing the session is what such a report leads to; in `checking` neither has it, so that the read button isn't pressed while the other only has to be waited for. Otherwise (something written, `by-hand`, `moved-on`, no flag) the read button has it as always, also beside a "Send to AI" that has it: one stands out in each column (reports.md R26). The two keep their place and size whichever has it. A press that is off is grey, fainter than the window's other buttons that are off, and has no ground. They wrap one under the other when narrow
- One line under them, always there, naming the button it is about: that the pane in the terminal closes too; with something written, that the read button sends it too, and what brings the press back (F4), in `checking` waiting too and in the permission states the permission too; in `checking`, that the press comes once the session finishes; while closing, with the ring of the settings' busy buttons; and after a close that failed, in the colour of a send that didn't go, what to do next, scrolled out from under the narrow window's band. It stands in for the read button's own line (`reportReadWritten`), and both buttons have `aria-describedby` to it. In `by-hand` and `moved-on` it isn't there and the read button's line is, which in `by-hand` also says to wait for the answer before closing the session (`reportByHandWritten`)
- "Written" is the window's `isUnsent(has)`, which counts what is typed in a field too
- `moved-on`, `by-hand` and a withdrawn report have no such button. In the permission states the button that gives the permission is in its place, with what it brings under it; after a refusal the line names the list in System Settings, by macOS's own name for it ("Automation", 「オートメーション」)
- When the session was closed with nothing written (`reportSessionClosed`), the side has no comments heading and no "Copy all": closing the report is the one button
- The concierge's line for the report and the read-aloud are unchanged

Words in `scripts/locales/report-closable.mjs`, every locale, after `user-reviewer`.

#### `SKILL.md` for such a report

- "Send it" gets a paragraph: send with `--closable` only when this is the session's last report, section 4's steps 2 and 3 find nothing left, and the report asks the user nothing, in its text either; not from a subagent, and not while another report waits. The user may then close the session from the report, and the command may never print a reply. On `not-closable`, send again without the flag
- "Send it" also has a paragraph for F12, and the `read` item of "Read what comes back" points to it when nothing is left
- "Read what comes back": `sessionClosed`: do nothing more and end the turn

#### Where the way of telling can miss

- Too careful (no press though the session could be closed): `send` run in the foreground in Claude Code; a background command that never ends beside it, a dev server say; a shell without a snapshot; a Codex rollout where more than 4 MB came after the send; a renamed or untitled conversation on a shared server, or two with one title; a version that changed any form above
- Not seen, so a press is offered: text typed at the prompt and not sent (Claude Code, and Codex with a process of its own; #80 has the same); work a session started detached (`nohup`, another terminal, a cloud task). The session's own word (F1) has to cover those
- Between the last check and the close, input can still come: the terminal can't be locked (as #80)

#### Where each requirement of such a report is met

| Requirement or basic design | Where |
|---|---|
| F1 says so at sending, only when nothing is lost and nothing is asked | `send --closable <path>`; "`SKILL.md` for such a report"; markers refused by the command |
| F2 told before the end | the notice at the top |
| F3 one press; the read button stays; words apart | "The press"; "The window" |
| F4 not with anything written; why; back when removed | the line under the buttons; `draft.json` read again at the press |
| F5 something new takes it away, typed or by itself, also in an open window | "Which state a report has", step 2 (`startedAgainAt`, shared with C7); the list's event; the `moved-on` file |
| F6 can't be closed from the app; permission; closed by hand or ended by itself, the open report stays to be read | `by-hand`, `permission-ask`, `permission-refused`; "When the session ends by itself or by hand" (`sessionClosed`, `reportSessionClosed`) |
| F7 no other pane; not one started again; failure leaves the report; never "no longer waits" after a close | "The press" 1, 2 and 4; the 20 s hold |
| F8 no other report lost | refused by the command; left out or `moved-on` in the app; read again at the press |
| F9 not a subagent's | "Which state a report has", step 1 |
| F10 Claude Code and Codex where #80 closes; the rest unchanged | step 4 with `waiting`; `closable` left out without the flag |
| F11 pass | "Tests and checks of such a report" |
| `--closable` with no path is still the answer | `from_args` |
| Refused at once: button, field, secret, media, another report | "The command and the reply" |
| The flag goes with the report | `meta.json`, `moved-on` in the report's folder |
| Counted from the send; the rest of the turn and the waiting aren't new | step 2 (`startedAgainAt` against `sentAt`) |
| #80's checks but one | step 4, `waiting: true` |
| Everything checked again right before | "The press" 1 |
| Ends once the pane is gone, without the waiting command | "The press" 2 and 3 |
| `SKILL.md` | "`SKILL.md` for such a report" |
| The concierge's line unchanged | "The window" |
| Words | `report-closable.mjs`, `user-reviewer` |

#### Tests and checks of such a report

- report-core: the arguments; `secret_marker::asks` against the page's reader on one table, code included
- `tests/reports-send.test.ts`: the flag in `meta.json`; refused for each marker, for media not taken and for another waiting report, leaving no folder; the same file sent again isn't refused; a `sessionClosed` reply gets `next`
- Rust, `report_closable.rs`, on lines and process lists written by hand in the forms above: Claude Code with one command, two, a `Monitor`, `busy`, no snapshot; who sent it; Codex waiting by each kind of call, a second command, one that exited, a child running and ended, a turn ended, an unknown form. The step from what was read to the state, as a table: 60 s, moved on, another report, permission. When a session ends: written or not, moved on, the 20 s hold; kept while the window is open and gone when it isn't; `send` alive (answered as it leaves the list, not before) or gone. `reads_a_real_codex_rollout` and `reads_a_real_claude_code_transcript` (opt-in, the file named on stdin) give what the same functions make of a file a real session wrote
- `focus/close.rs`: the title with a spinner is taken only with `waiting` and only on the target; the tests of #80 as they are; the tmux test also looks that the pane is gone
- Page: `AGENTS.md` text isn't input (a close request keeps its line); a session woken by another session's message, by a finished background task or by a scheduled wake, that worked and stopped again between two polls, has moved on, for a report and for a close request; what is sent for each report
- Window, on the mock, headless in Chromium and WebKit (`tools/report-closable-check.mjs`): every state, writing and removing it, closing, failed, and the session closed while its report is open
- In the app, only on panes made for the check: F11 with Claude Code in Ghostty, Codex with a process of its own and on a shared server, each with a second pane that must stay
