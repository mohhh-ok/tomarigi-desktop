// The calls auto mode blocked that Claude Code asks the user about once the turn is over, as src-tauri reads them
// (blocked_calls.rs; docs/design/waiting-question-mark.md "A call that auto mode blocked")

export interface BlockedCall {
  key: string;
  /** What the call does, in the model's words */
  label: string;
  /** When its turn ended */
  at: string;
}

/** What scan_peer_names leaves for its next read, passed back as it came. pending: oldest first, the order asked in */
export interface BlockedCalls {
  pending: BlockedCall[];
}

/**
 * The call Claude Code asks about now. startedAt: when the session's process started; a block from before it was asked
 * about by a process that has ended, and its prompt went with it
 */
export function blockedCallAsked(calls: BlockedCalls | undefined, startedAt: number | undefined): BlockedCall | undefined {
  return calls?.pending.find((c) => startedAt === undefined || !(Date.parse(c.at) < startedAt));
}
