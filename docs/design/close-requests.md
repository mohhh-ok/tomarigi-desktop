# Close requests

From a report's window the user asks the session that sent it whether the session can be closed; the session checks, gets ready to be closed, and answers "it can be closed" or "not yet, because …", and the concierge shows that answer, so the user can close sessions on the session's own word without reading each one (the user: 「tomarigireportで、終了リクエストボタンを作って欲しい。もくてきは、閉じていいかをせっしょんにはんだんさせて、閉じていいというげんちをとること。ユーザーは楽に判断してそれをとじれるようになる。」). Name: 終了リクエスト / close request (the user's word).

Decisions the user made (2026-12-20, answering Claude's questions): the answer is shown in the app, not only written in the conversation (「アプリにも出す」); the session does the preparations that can be undone before answering, not only judge (「片付けてから答える」).

Status: requirements and basic design written; detailed design and building not started.

## The user's first minutes

1. A session sends a report (see "Reports"). The user reads it in the report window and, besides "Send to AI", sees the close request button
2. The user presses it, with or without comments written. The window closes as after "Send to AI"
3. The concierge says 「<session name> が閉じてよいか確かめています」 at once
4. The session answers the comments if there are any, then checks what closing it would lose, does the preparations that can be undone, and answers
5. The concierge's line changes to 「<session name> は閉じて大丈夫です」, or 「<session name> はまだ閉じられません：<reason>」. Clicking it jumps to that session's terminal pane, where the user closes it, or deals with the reason
6. Once the session is closed (its bird removed), the line goes

## Requirements

- C1. Every report window that is still waiting for the user has a close request button beside "Send to AI". It can be pressed with nothing written; what the user wrote (comments, the note, attachments) is sent with it, so one press both sends the comments and asks (Claude's decision). A withdrawn report (the agent no longer waits) has no such button, since nothing can reach the session; one withdrawn at the moment of the press is handled as "Send to AI" is then (the window says the agent no longer waits, and nothing is asked)
  - Scope: the button is on reports, as the user asked (「tomarigireportで」). A session with no report waiting can't be asked from the app: the report's reply is the only way the app reaches a session today. Asking any session (from its bird, say) is left until the user asks for it
- C2. After the press, the session that sent the report answers the comments as for "Send to AI", then decides whether it can be closed: whether closing it now would lose something that exists only in it (work in progress, background work it started, sub-sessions or child sessions it started, results it hasn't saved, questions to the user still open, things it promised another session, uncommitted or unpushed work of its own)
- C3. Before answering, the session does the preparations that can be undone and that need no decision from the user (closing child sessions that have finished and whose work is taken in, writing its remaining tasks somewhere that outlives it, stopping servers it started). It never does what can't be undone, what belongs to the user or to another session, or what needs the user's say (pushing, discarding work not taken in, touching another session's changes): each of those is a reason it can't be closed yet (the user's decision: 「片付けてから答える」)
- C4. The session gives its answer both in the conversation (in full: what it did, and each reason with what would make it closable) and to the app (closable, or not yet with a short reason)
- C5. The concierge shows, per session, one line from the press until the line goes:
  - checking: 「<name> が閉じてよいか確かめています」
  - closable: 「<name> は閉じて大丈夫です」
  - not yet: 「<name> はまだ閉じられません：<reason>」
  - no answer: the session finished what it was doing after the request without answering the app (it failed, was stopped, or ignored the request): 「<name> から閉じてよいかの返事がありません」. Without this the user would wait on "checking" forever (Claude's decision)
  Clicking any of them jumps to that session's terminal pane (a chick's line to its parent's pane), as clicking its bird does. Shown in the Garden's concierge bubble and in the Concierge tab, in every build, like the report lines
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
- "No answer" (C5) and "starts working again" (C7) are read from the bird's state ("Bird states"), which every agent has: after the press, the session has been working and is then no longer working (done, needs reply, dozing) with no answer recorded. Not yet checked, for the detailed design to check against real transcripts before building: Claude Code, which ran the report command in the background, may have ended its turn before the press and starts a new one when the reply comes, so "working, then not" must be counted from after the press; Codex waits in the foreground inside one turn, and its turn end is read by the 6-second rule only. If either can't be told reliably, the detailed design comes back with the reason and another way rather than bending C5
- A chick (C8): a chick shares its parent's session id, so the answer from the parent lands on the parent's line. How the chick hands the request up, and what happens when the chick has already ended, is for the detailed design to check in Claude Code and Codex
- Not sent to the concierge's advice request or to the plugins (as the report lines aren't)
- The button's label and the lines' words are checked by `user-reviewer` before the user sees them; 終了リクエスト is the user's word for the button and the starting point
