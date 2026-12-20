// Close requests (docs/design/close-requests.md "The steps the page takes"): which of the deciding sessions
// the page asks about have their transcript in a watched folder. Such a session with no bird has no process the app
// can find, so its request goes even when this run never saw its bird
import { codexSessionsDir, codexThreadIdOf, findCodexRollout, rememberCodexParent } from "./codex-rollout";
import type { ReportAgent } from "./session-of-view";
import { sessionIdOfViewId } from "./session-liveness";
import type { RootEntry } from "./settings-store";
import { readCodexTailCached } from "./session-tail";

export function deciderKey(agent: ReportAgent, sessionId: string): string {
  return `${agent}:${sessionId}`;
}

/**
 * The keys (deciderKey) among asked whose transcript is in one of roots. claudeTranscriptIds: the view ids of the Claude
 * Code transcripts the scan has listed. A Codex child's rollout isn't counted: its parent is remembered instead, and
 * the page moves the request to the parent. keepIds gets the rollouts whose tail was read, so the cache keeps them
 */
export async function watchedDeciders(
  roots: RootEntry[],
  asked: Iterable<string>,
  claudeTranscriptIds: Iterable<string>,
  keepIds: Set<string>,
): Promise<Set<string>> {
  const out = new Set<string>();
  const wanted = [...asked];
  if (wanted.length === 0) return out;
  const claudeRoots = roots.filter((r) => r.kind === "claude").map((r) => `${r.id}/`);
  const claudeSessions = new Set<string>();
  for (const id of claudeTranscriptIds) if (claudeRoots.some((p) => id.startsWith(p))) claudeSessions.add(sessionIdOfViewId(id));
  const codexRoots = roots.filter((r) => r.kind === "codex");
  for (const key of wanted) {
    const [agent, sessionId] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    if (agent === "claude" && claudeSessions.has(sessionId)) out.add(key);
    // A thread id is what a rollout's name ends with; anything else would make findCodexRollout walk every day folder
    if (agent !== "codex" || codexThreadIdOf(`-${sessionId}.jsonl`) !== sessionId) continue;
    for (const root of codexRoots) {
      const sessionsDir = await codexSessionsDir(root.handle);
      const rollout = sessionsDir && (await findCodexRollout(root.id, sessionsDir, sessionId));
      if (!rollout) continue;
      const id = `${root.id}/codex/${rollout.path}`;
      const tail = await readCodexTailCached(id, rollout.file);
      keepIds.add(id);
      if (tail.threadSource === undefined || tail.threadSource === "user") {
        out.add(key);
      } else if (tail.parentThreadId) {
        rememberCodexParent(sessionId, tail.parentThreadId);
      }
      break;
    }
  }
  return out;
}
