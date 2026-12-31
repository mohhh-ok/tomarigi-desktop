// The shape of a Claude Code transcript line and the reads every part of the transcript parsing shares (see the header of
// lib/transcript.ts)

export interface TranscriptEntry {
  type?: string;
  // The session the line was written in. A transcript started as a fork begins with its parent's lines copied with the
  // parent's id (see isForeignLine)
  sessionId?: unknown;
  subtype?: unknown; // On a `system` line (e.g. away_summary, see isOutsideTurnLine)
  // Claude Code sets it on a queued line it writes to the transcript only, without starting a turn (see isOutsideTurnLine)
  queueTranscriptOnly?: unknown;
  isMeta?: boolean;
  isSidechain?: boolean;
  turnOrigin?: unknown; // Who started the turn of a prompt ("human", "sdk", "host_synthetic", "peer", ...)
  interruptedByShutdown?: boolean;
  timestamp?: string;
  continuedInSessionId?: unknown; // On a `continued-in` line (see TailInfo.continuedIn)
  // id: an assistant line's response. Its parallel calls are a line each, with the same id
  message?: { id?: unknown; role?: string; content?: unknown };
  cwd?: unknown;
  entrypoint?: unknown; // Internal field on user/assistant/attachment/system lines. See the TailInfo.entrypoint comment
  operation?: unknown; // On a queue-operation line: enqueue, dequeue, …
  content?: unknown; // Body of a queue-operation line (raw task-notification text, a string). Unused for other types
  // Execution metadata on tool_result entries. Used only for the chick completion signal
  // (collectChickSignals). isAsync:true means "async launch confirmation of the Agent tool", which comes
  // back right after launch with the same tool_use_id as the launching tool_use (confirmed on real data).
  // It is not a completion and must be excluded (otherwise a background chick is misjudged as "done" a few
  // seconds after launch)
  // backgroundTaskId is the task-id on the launch confirmation of a command started with run_in_background
  // (see TailInfo.backgroundTaskStarts)
  // scheduledFor / stopped are on a ScheduleWakeup result, id / nextFireAt / recurring on a CronCreate result, and taskId /
  // timeoutMs / persistent on a Monitor result (see TailInfo.wakes)
  toolUseResult?: {
    isAsync?: boolean;
    backgroundTaskId?: string;
    // The file the background command's output goes to, held open while it runs (backgroundStartOf in lib/transcript-wakes.ts)
    backgroundOutputPath?: unknown;
    scheduledFor?: unknown;
    stopped?: unknown;
    id?: unknown;
    nextFireAt?: unknown;
    recurring?: unknown;
    taskId?: unknown;
    timeoutMs?: unknown;
    persistent?: unknown;
    // SendMessage's result: false when the message wasn't sent (e.g. no session by that name is reachable)
    success?: unknown;
  };
  // On the denied result of a call auto mode blocked that Claude Code asks the user about once the turn is over
  toolDenialAskedLater?: unknown;
  // Sender on the isMeta user line that received a cross-session message (kind: "peer" and name)
  // from is the sender's address; for a Claude desktop app session it is its local_… id (docs/design/watching.md "Watching")
  // senderTaskId: the line is a report of the session's own subagent, which Claude Code writes as a "peer" message
  origin?: { kind?: unknown; name?: unknown; from?: unknown; verifiedPeerPid?: unknown; senderTaskId?: unknown };
  // Cross-session messages that arrive mid-work are recorded in an attachment (queued_command) with the same origin
  attachment?: { origin?: { kind?: unknown; name?: unknown; from?: unknown } };
}

export interface Block {
  type?: string;
  name?: string;
  text?: string;
  id?: string; // id of a tool_use block (a tool_result names it in tool_use_id)
  input?: unknown; // Input of a tool_use block (used by summarizeToolInput to build the input summary)
  tool_use_id?: string; // id of the tool_use a tool_result block answers. Used to match chick completion signals
  is_error?: boolean; // A tool_result block of a call that failed
}


/**
 * Whether a transcript line is another session's: its `sessionId` is a string other than the session's own. A
 * transcript started as a fork (a side chat, or a fork another session started) begins with a copy of its parent's
 * lines, which keep the parent's `sessionId`; nothing is read from them (docs/design/side-chats-and-forks.md "Side chats and forked sessions
 * of the Claude desktop app"). A line without `sessionId`, or a read without an own id, counts as own.
 * is_foreign_line in src-tauri is the same rule
 */
export function isForeignLine(entry: { sessionId?: unknown }, ownSessionId: string | undefined): boolean {
  return ownSessionId !== undefined && typeof entry.sessionId === "string" && entry.sessionId !== ownSessionId;
}


/** The text of a message's content: a string, or its text blocks joined by newlines (message_text in src-tauri) */
export function messageText(content: unknown): string {
  return typeof content === "string" ? content : asBlocks(content).map((b) => b.text ?? "").join("\n");
}

/** The text of a tool_result block's content */
export function toolResultText(block: Block): string {
  return messageText((block as { content?: unknown }).content);
}


/**
 * A line Claude Code writes while the session sits idle that neither starts nor belongs to a turn: the recap written
 * while the user is away (system / away_summary), and a queued line written to the transcript only (queueTranscriptOnly,
 * e.g. the task-notification of a background agent whose report was already taken, written right after the turn's
 * turn_duration). It doesn't move lastEventAt, the turn's end, the state or the turn starts: it made a finished session
 * look working. Measured on the local transcripts: 3,692 of 3,942 away_summary lines came more than 6 seconds after the
 * last user / assistant line and were not followed by one within 30 seconds; none of 5,038 queueTranscriptOnly user
 * lines was followed by an assistant line or an API request within 30 seconds, and 2,290 of them came right after
 * turn_duration (docs/design/bird-states.md "Bird states")
 */
export function isOutsideTurnLine(entry: TranscriptEntry): boolean {
  return (entry.type === "system" && entry.subtype === "away_summary") || entry.queueTranscriptOnly === true;
}

/** The line Claude Code writes once a turn is over. In the local transcripts it always came right after the turn's last
 * assistant text (docs/design/bird-states.md "Bird states") */
export function isTurnEndLine(entry: TranscriptEntry): boolean {
  return entry.type === "system" && entry.subtype === "turn_duration";
}

/** Whether a queue-operation line only says that a background command was stopped, or takes that notice off the queue
 * (`afterOne`: the line before it was one). Claude Code writes both as it exits, having stopped its commands, and no turn
 * follows; in a session that goes on, the turn it starts writes lines of its own */
export function isStoppedNoticeLine(entry: TranscriptEntry, afterOne: boolean): boolean {
  if (entry.type !== "queue-operation") return false;
  if (entry.operation === "dequeue") return afterOne;
  return entry.operation === "enqueue" && taskNotificationOf(entry.content) !== undefined && String(entry.content).includes("<status>killed</status>");
}

export const TASK_NOTIFICATION_TAG = "<task-notification>";
const TASK_STATUS_TAG = "<status>";
const TASK_ID_PATTERN = /<task-id>([^<]+)<\/task-id>/;

/** The task-id of a <task-notification> text, and whether it carries a <status> (a monitor's events come without one) */
export function taskNotificationOf(text: unknown): { taskId: string; hasStatus: boolean } | undefined {
  if (typeof text !== "string" || !text.includes(TASK_NOTIFICATION_TAG)) return undefined;
  const taskId = text.match(TASK_ID_PATTERN)?.[1];
  return taskId ? { taskId, hasStatus: text.includes(TASK_STATUS_TAG) } : undefined;
}


export function parseTimestamp(timestamp: string | undefined): number | null {
  if (!timestamp) return null;
  const at = Date.parse(timestamp);
  return Number.isNaN(at) ? null : at;
}


// Limit shared across TailEvent.text (used for both user utterances and tool_use input summaries)
export const TEXT_FIELD_LIMIT = 500;


export function asBlocks(content: unknown): Block[] {
  // When content comes as a plain string (a simple user utterance), fill in text too. Previously only type
  // was set and text was dropped, so the user utterance input (userTextOf) was always empty in
  // this case
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (Array.isArray(content)) return content as Block[];
  return [];
}

/** The text blocks of a user message joined, the first `limit` characters; undefined when it has no text */
export function userTextOf(content: unknown, limit = TEXT_FIELD_LIMIT): string | undefined {
  const parts = asBlocks(content).filter((b) => b.type === "text" && b.text).map((b) => b.text as string);
  if (parts.length === 0) return undefined;
  return parts.join("\n").slice(0, limit);
}

/** Whether a user line is a tool's result rather than a message */
export function hasToolResult(entry: TranscriptEntry): boolean {
  return asBlocks(entry.message?.content).some((b) => b.type === "tool_result");
}

/** Who started a line's turn: its turnOrigin, else its origin.kind; undefined when it says neither (an older line) */
export function originOf(entry: TranscriptEntry): string | undefined {
  if (typeof entry.turnOrigin === "string") return entry.turnOrigin;
  return typeof entry.origin?.kind === "string" ? entry.origin.kind : undefined;
}

// Extracts the content of `<command-name>` from the echo of a slash command.
// The order of `<command-name>` and `<command-message>` differs by command (/clear has command-name
// first, /event-log has command-message first), so it searches the whole text instead of matching the start
export const COMMAND_NAME_PATTERN = /<command-name>([^<]*)<\/command-name>/;
