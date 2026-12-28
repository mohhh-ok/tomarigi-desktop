// Tomarigi's side of the reports' border (lib/report-host.ts): the birds as the sessions that reports come from
import { basename } from "./paths";
import { codexThreadIdOf } from "./codex-rollout";
import { paneSourceOf, sessionIdOfViewId } from "./session-liveness";
import { pendingWakeOf } from "./session-wake";
import { wakeCache } from "./session-store";
import type { AgentSession, ReportSession } from "./report-host";
import type { BirdState, SessionView } from "./session-types";
import type { RootEntry } from "./settings-store";

function isCodexView(view: SessionView): boolean {
  return view.slug.startsWith("codex:");
}

/** The bird's session, or undefined when its file name has none */
function sessionOfView(view: SessionView): AgentSession | undefined {
  const agent = isCodexView(view) ? "codex" : "claude";
  const sessionId = agent === "codex" ? codexThreadIdOf(basename(view.id)) : sessionIdOfViewId(view.id);
  return sessionId ? { agent, sessionId } : undefined;
}

/**
 * When the session last started on something, whoever or whatever started it; 0 when nothing was read. After its word
 * that it can be closed, the word no longer holds (C7, F5). turnAt has the turns inputAt doesn't: another session's
 * message is a meta line
 */
export function startedAgainAt(view: Pick<SessionView, "transcript" | "turnFrom" | "typedMessages">): number {
  return Math.max(view.transcript?.inputAt ?? 0, view.transcript?.turnAt ?? 0, view.turnFrom ?? 0, view.typedMessages?.at(-1)?.at ?? 0);
}

const STATE: Record<BirdState, ReportSession["state"]> = { working: "working", waiting: "waiting", done: "stopped", dozing: "stopped" };

/** In the birds' order. A chick is its parent's, not a session of its own */
export function sessionsForReports(views: readonly SessionView[], roots: readonly RootEntry[]): ReportSession[] {
  return views.flatMap((view) => {
    const session = sessionOfView(view);
    if (!session) return [];
    return {
      ...session,
      id: view.id,
      name: view.project,
      chicks: (view.chicks ?? []).map(({ id, name }) => ({ id, name })),
      state: STATE[view.state],
      sinceMs: view.sinceMs,
      ...(view.transcript && { transcript: view.transcript }),
      startedAgainAt: startedAgainAt(view),
      // Read when asked: the scan changes the pids and the wakes in place
      pane: () => paneSourceOf(session.agent, view.id, roots),
      wakePending: (now) => pendingWakeOf(wakeCache.get(view.id) ?? new Map(), now),
    };
  });
}
