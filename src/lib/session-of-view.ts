// Which agent's session a bird is, as the report command names it (agent, session id): the one rule reports and close
// requests both match a session to its bird with
import { basename } from "./paths";
import { codexThreadIdOf } from "./codex-rollout";
import { sessionIdOfViewId } from "./session-liveness";
import type { SessionView } from "./session-types";

export type ReportAgent = "claude" | "codex";

function isCodexView(view: SessionView): boolean {
  return view.slug.startsWith("codex:");
}

/** The bird's session, or undefined when its file name has none */
export function sessionOfView(view: SessionView): { agent: ReportAgent; sessionId: string } | undefined {
  const agent: ReportAgent = isCodexView(view) ? "codex" : "claude";
  const sessionId = agent === "codex" ? codexThreadIdOf(basename(view.id)) : sessionIdOfViewId(view.id);
  return sessionId ? { agent, sessionId } : undefined;
}

/** The bird of a session, not a chick */
export function viewOfSession(agent: ReportAgent, sessionId: string, views: SessionView[]): SessionView | undefined {
  return views.find((v) => {
    const s = sessionOfView(v);
    return s?.agent === agent && s.sessionId === sessionId;
  });
}
