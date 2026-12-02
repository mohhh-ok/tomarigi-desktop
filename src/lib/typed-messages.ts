// The messages the user typed into a session, the source of the Requests tab's rows (docs/design/requests.md "What a
// typed message is"). Only what the user typed counts: another session's message, a task notification, the desktop
// app's own prompts, a compaction summary or a built-in command's echo never do
import type { TranscriptEntry } from "./transcript-entry";
import type { TailEvent } from "./transcript";
import { formatSnippet } from "./session-snippet";
import { isChildSession, type FirstPrompt } from "./watching";

export interface TypedMessage {
  at: number;
  text: string;
}

/** Characters of a typed message kept (as the turn verdicts' user messages) */
export const TYPED_MESSAGE_CHARS = 500;
/** Typed messages kept per session, the newest */
export const TYPED_MESSAGES_KEPT = 10;

// An older form of another session's message, written as a plain user line with no origin
const OLDER_PEER_MESSAGE = "Another Claude session sent a message";
const COMMAND_NAME = /<command-name>([^<]*)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;

type Block = { type?: string; text?: string };

function textOf(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  const parts = (content as Block[]).filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text!);
  return parts.length > 0 ? parts.join("\n") : undefined;
}

/** The text of a typed line: a typed command as its name and arguments, other text as is; undefined for machine text */
function typedText(raw: string): string | undefined {
  const command = COMMAND_NAME.exec(raw);
  if (command) {
    const args = COMMAND_ARGS.exec(raw)?.[1]?.trim();
    return [command[1].trim(), args].filter(Boolean).join(" ");
  }
  if (formatSnippet(raw) === undefined) return undefined;
  return raw;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * The message a Claude Code transcript line holds when the user typed it, else undefined: a user line (not meta, not a
 * tool result, not a compaction summary) whose turnOrigin, or else origin.kind, is human, or that has neither and isn't
 * machine text or an older message from another session; or a prompt the user typed while the agent worked (an
 * attachment queued_command with origin human). A typed command counts only with origin human: a built-in command's
 * echo has no origin
 */
export function typedMessageOf(entry: TranscriptEntry, at: number): TypedMessage | undefined {
  const e = entry as TranscriptEntry & {
    isCompactSummary?: unknown;
    attachment?: { type?: unknown; origin?: { kind?: unknown }; prompt?: unknown };
  };
  if (e.type === "attachment") {
    const a = e.attachment;
    if (a?.type !== "queued_command" || a.origin?.kind !== "human" || e.isMeta) return undefined;
    const raw = textOf(a.prompt);
    const text = raw && typedText(raw);
    return text ? { at, text: text.slice(0, TYPED_MESSAGE_CHARS) } : undefined;
  }
  if (e.type !== "user" || e.isMeta || e.isSidechain || e.isCompactSummary === true) return undefined;
  const content = e.message?.content;
  if (Array.isArray(content) && (content as Block[]).some((b) => b?.type === "tool_result")) return undefined;
  const origin = str(e.turnOrigin) ?? str(e.origin?.kind);
  const raw = textOf(content);
  if (!raw) return undefined;
  if (origin === undefined) {
    if (COMMAND_NAME.test(raw) || raw.trimStart().startsWith(OLDER_PEER_MESSAGE)) return undefined;
  } else if (origin !== "human") {
    return undefined;
  }
  const text = typedText(raw);
  return text ? { at, text: text.slice(0, TYPED_MESSAGE_CHARS) } : undefined;
}

/** Another agent's typed messages: its adapter's user events not marked as machine (lib/agents.ts), without machine text
 * (text that starts with a tag, such as context an agent writes as a user message) */
export function typedFromEvents(events: readonly TailEvent[]): TypedMessage[] {
  return events
    .filter((e): e is TailEvent & { text: string } => e.kind === "user" && !e.machine && !!e.text && formatSnippet(e.text) !== undefined)
    .map((e) => ({ at: e.at, text: e.text.slice(0, TYPED_MESSAGE_CHARS) }));
}

/** The time of a session's first prompt when another session started it (isChildSession), else undefined: that prompt
 * is the brief its starter gave it, not a request (docs/design/requests.md "What a typed message is") */
export function childBriefAt(first: FirstPrompt | undefined | null): number | undefined {
  if (!first || !isChildSession(first)) return undefined;
  const at = Date.parse(first.at);
  return Number.isFinite(at) ? at : undefined;
}

/** The typed messages without a child's first prompt (childBriefAt); the child's later ones stay */
export function withoutChildBrief(messages: readonly TypedMessage[], first: FirstPrompt | undefined | null): TypedMessage[] {
  const at = childBriefAt(first);
  return at === undefined ? [...messages] : messages.filter((m) => m.at !== at);
}

// A prompt typed while the agent works may be written twice, as the queued attachment and later as a user line; the
// same text within this long is taken as one message
const SAME_MESSAGE_MS = 2 * 60_000;

/** The newest TYPED_MESSAGES_KEPT of two lists, by time, without repeats, oldest first */
export function mergeTyped(kept: readonly TypedMessage[], read: readonly TypedMessage[]): TypedMessage[] {
  const all = [...kept, ...read].sort((a, b) => a.at - b.at);
  const out: TypedMessage[] = [];
  for (const m of all) {
    if (out.some((o) => o.text === m.text && m.at - o.at <= SAME_MESSAGE_MS)) continue;
    out.push(m);
  }
  return out.slice(-TYPED_MESSAGES_KEPT);
}
