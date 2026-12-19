import { asBlocks, hasToolResult, isOutsideTurnLine, messageText, originOf, toolResultText, type TranscriptEntry } from "./transcript-entry";
import type { TurnStarter } from "./watching-turns";
// The sessions a session exchanged messages with, and where its turns start, from its transcript lines (TailInfo.peerNames,
// turnSends; docs/design/watching.md "Watching")

const CROSS_SESSION_FROM_NAME = /<cross-session-message\b[^>]*\bfrom-name="([^"]+)"/g;
// The Claude desktop app's session id, the address of its sessions (docs/design/watching.md "Watching")
const HOST_SESSION_ID = /^local_[0-9a-fA-F-]+$/;
// The text of the desktop app's start_session result: `Started session "…" (session_id: local_…, …)`
const STARTED_SESSION_ID = /^Started session [\s\S]*?\(session_id: (local_[0-9a-fA-F-]+)[,)]/;
// The shared notes folder the desktop app names in the first prompt of a session another session started:
// `…/side-session-notes/local_…`, the starter's id
const NOTES_FOLDER_ID = /side-session-notes\/(local_[0-9a-fA-F-]+)/;

function hostSessionIdOf(value: unknown): string | undefined {
  return typeof value === "string" && HOST_SESSION_ID.test(value) ? value : undefined;
}


/**
 * Whether a prompt's turnOrigin says the app wrote it, not the user: anything but "human" (the desktop app's "sdk" /
 * "host_synthetic", another session's "peer", ...). Same rule as written_by_app in src-tauri
 */
export function writtenByApp(turnOrigin: unknown): boolean {
  return typeof turnOrigin === "string" && turnOrigin !== "human";
}

/**
 * The starter's id the desktop app names in the first prompt of a session another session started: its shared notes
 * folder, `…/side-session-notes/local_…` (docs/design/watching.md "Watching"). Only for the transcript's first prompt (a user
 * line that isn't meta or a subagent's), and only when the app wrote it: a later notice may quote another folder
 */
export function firstPromptStarterOf(entry: TranscriptEntry): string | undefined {
  if (!writtenByApp(entry.turnOrigin)) return undefined;
  return messageText(entry.message?.content).match(NOTES_FOLDER_ID)?.[1];
}

/** Whether a line is the kind the first prompt is: a user line, not meta, not a subagent's (as scan_peer_names) */
export function isFirstPromptCandidate(entry: TranscriptEntry): boolean {
  return entry.type === "user" && entry.isMeta !== true && entry.isSidechain !== true && typeof entry.timestamp === "string";
}

/** Drops the display " [ref]" from a SendMessage recipient name (the ListAgents format; SendMessage in the docs) */
function peerNameOf(to: string): string | undefined {
  const name = to.replace(/\s*\[[^\]]*\]\s*$/, "").trim();
  // "main" (the parent conversation) and agent ids (a...-...) are not cross-session links
  if (!name || name === "main") return undefined;
  return name;
}

/**
 * Gets, from one line, the names of peers exchanged with via cross-session messages (TailInfo.peerNames).
 * Sent: input.to of the assistant's SendMessage tool_use. Received: origin.name on the isMeta user line
 * (when kind is "peer"), otherwise <cross-session-message from-name="…"> in the body. Messages that arrived
 * mid-work: origin.name of the attachment (queued_command). The Claude desktop app's sessions also give their
 * local_… id: origin.from of a received message, session_id of the app's send_message, and the id in the text of
 * its start_session result; they are matched against hostSessionId. Same rules as scan_peer_names in src-tauri
 */
export function collectPeerNames(entry: TranscriptEntry): string[] {
  const names: string[] = [];
  if (entry.type === "assistant") {
    names.push(...sentPeerNamesOf(entry));
  } else if (entry.type === "attachment") {
    const origin = entry.attachment?.origin;
    if (origin?.kind === "peer" && typeof origin.name === "string" && origin.name) names.push(origin.name);
    const from = origin?.kind === "peer" ? hostSessionIdOf(origin.from) : undefined;
    if (from) names.push(from);
  } else if (entry.type === "user" && entry.isMeta) {
    if (entry.origin?.kind === "peer" && typeof entry.origin.name === "string" && entry.origin.name) {
      names.push(entry.origin.name);
      const from = hostSessionIdOf(entry.origin.from);
      if (from) names.push(from);
    } else {
      for (const m of messageText(entry.message?.content).matchAll(CROSS_SESSION_FROM_NAME)) names.push(m[1]);
    }
  } else if (entry.type === "user") {
    // The tool result that started a desktop app session carries its id in the text
    for (const block of asBlocks(entry.message?.content)) {
      if (block.type !== "tool_result") continue;
      const id = toolResultText(block).match(STARTED_SESSION_ID)?.[1];
      if (id) names.push(id);
    }
  }
  return names;
}

/**
 * The messages an assistant line sends: to is input.to of SendMessage or session_id of the desktop app's send_message
 * (collectPeerNames, TailInfo.turnSends); text is SendMessage's message when it is text (a structured protocol message
 * such as shutdown_request has none to judge), or the desktop app's send_message's message (or text)
 */
export function sendsOf(entry: TranscriptEntry): { to: string; text?: string; id?: string }[] {
  if (entry.type !== "assistant") return [];
  const sends: { to: string; text?: string; id?: string }[] = [];
  for (const block of asBlocks(entry.message?.content)) {
    if (block.type !== "tool_use") continue;
    const input = block.input as { to?: unknown; session_id?: unknown; message?: unknown; text?: unknown } | undefined;
    const to =
      block.name === "SendMessage"
        ? typeof input?.to === "string"
          ? peerNameOf(input.to)
          : undefined
        : block.name?.endsWith("__send_message")
          ? hostSessionIdOf(input?.session_id)
          : undefined;
    if (!to) continue;
    const text = typeof input?.message === "string" ? input.message : typeof input?.text === "string" ? input.text : undefined;
    sends.push({ to, ...(text !== undefined && { text }), ...(block.id && { id: block.id }) });
  }
  return sends;
}

/**
 * The tool results a user line gives, by the tool_use id they answer: failed when the result is an error or the tool says
 * it didn't succeed (SendMessage's `success: false`, e.g. no session by that name is reachable). tool_results_of in
 * src-tauri is the same rule
 */
export function toolResultsOf(entry: TranscriptEntry): { id: string; failed: boolean }[] {
  if (entry.type !== "user") return [];
  const unsuccessful = entry.toolUseResult?.success === false;
  return asBlocks(entry.message?.content).flatMap((block) =>
    block.type === "tool_result" && block.tool_use_id
      ? [{ id: block.tool_use_id, failed: block.is_error === true || unsuccessful }]
      : [],
  );
}

export function sentPeerNamesOf(entry: TranscriptEntry): string[] {
  return sendsOf(entry).map((s) => s.to);
}

function textSends(sends: readonly { to: string; text?: string }[]): { to: string; text: string }[] {
  return sends.flatMap((s) => (s.text?.trim() ? [{ to: s.to, text: s.text }] : []));
}

/**
 * The names and the texts of one line's sends from a single read of it (sendsOf): every send's name, and the messages
 * that have text to judge; a send without text is left out of those
 */
export function sentOf(entry: TranscriptEntry): {
  names: string[];
  messages: { to: string; text: string }[];
  ids: { id: string; to: string }[];
} {
  const sends = sendsOf(entry);
  return {
    names: sends.map((s) => s.to),
    messages: textSends(sends),
    ids: sends.flatMap((s) => (s.id ? [{ id: s.id, to: s.to }] : [])),
  };
}

/**
 * Whether a line is a prompt that starts a turn, as turn_starter in src-tauri reads it: a user line, not a subagent's
 * or a tool result, not a line outside any turn (isOutsideTurnLine), and not meta unless it is a message from another
 * session; a line that says nothing of where it came from (no turnOrigin, no origin.kind) isn't counted. What arrives
 * while it works is an attachment and doesn't start one
 */
export function startsTurn(entry: TranscriptEntry): boolean {
  if (entry.type !== "user" || entry.isSidechain || isOutsideTurnLine(entry)) return false;
  if (entry.isMeta && entry.turnOrigin !== "peer" && entry.origin?.kind !== "peer") return false;
  if (hasToolResult(entry)) return false;
  return originOf(entry) !== undefined;
}

/** Who started the turn a line starts (startsTurn), as turn_starter in src-tauri reads it; undefined when it starts none */
export function turnStarterOf(entry: TranscriptEntry): TurnStarter | undefined {
  if (!startsTurn(entry)) return undefined;
  const kind = originOf(entry);
  if (kind === "human") return { kind: "typed" };
  const o = entry.origin;
  const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);
  if (kind !== "peer" || str(o?.senderTaskId)) return { kind: "other" };
  const pid = typeof o?.verifiedPeerPid === "number" ? o.verifiedPeerPid : undefined;
  const name = str(o?.name);
  const from = str(o?.from);
  return { kind: "peer", ...(name && { name }), ...(pid !== undefined && { pid }), ...(from && { from }) };
}
