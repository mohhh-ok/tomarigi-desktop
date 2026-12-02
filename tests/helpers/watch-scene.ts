// A set of running sessions and their links, read as a scan reads them: a stand-in for the WatchLinks that
// resolveWatchLinks gives, to pass to takenOverWorld, and the peer links of each session
import type { LiveSession, PeerLink, SessionView } from "../../src/lib/session-types.ts";
import type { WatchLinks } from "../../src/lib/session-watch.ts";
import { isChildSession, startedBySession, type FirstPrompt } from "../../src/lib/watching.ts";
import type { LatestTurn } from "../../src/lib/watching-turns.ts";

export interface SceneSession {
  startedAt: number;
  first: FirstPrompt;
  /** Defaults to its place in the scene + 1 */
  pid?: number;
  /** Defaults to its id */
  name?: string;
  /** Who started its latest turn, as rememberLatestTurn keeps it */
  turn?: LatestTurn;
  /** The user typed its latest turn (stands for a turn started by typing when turn isn't given) */
  typed?: boolean;
  active?: boolean;
  lastActiveAt?: number;
  lastWriteAt?: number;
  /** Has a view id (default yes); one off screen is in another watched folder */
  onScreen?: boolean;
}
/** A first prompt without a SessionStart hook line, as the desktop app writes it: its time isn't compared with anything */
export const desktopPrompt = (turnOrigin: string | null | undefined, namedAtLaunch = false): FirstPrompt => ({
  turnOrigin,
  namedAtLaunch,
  at: "2026-01-01T00:00:00.000Z",
});
/** Started by another session with the desktop app's start_session */
export const DESKTOP_CHILD = desktopPrompt("sdk");
/** Started by the user in the desktop app */
export const DESKTOP_USER = desktopPrompt("human");

/** The scene's session "child" as the app shows it: done, its turn verdict asking, its parent taking it over */
export const takenOverChildView = (over: Partial<SessionView> & Pick<SessionView, "sinceMs">): SessionView => ({
  id: "child",
  project: "app-x",
  slug: "child",
  state: "done",
  ask: { status: "asking" },
  parentTakesOver: true,
  ...over,
});

export type Scene ={ sessions: Record<string, SceneSession>; links: [string, string][]; linkTimes?: (number | undefined)[] };

export type SceneWatchLinks = Pick<
  WatchLinks,
  "liveBySessionId" | "viewIdBySessionId" | "peerLinksOf" | "startedBySessionOf" | "childOf" | "latestTurnOf" | "firstLinkedAt"
>;

export const viewId = (id: string) => `root/${id}.jsonl`;

const latestTurnOf = (s: SceneSession): LatestTurn | undefined =>
  s.turn ?? (s.typed ? { starter: { kind: "typed" }, peers: [] } : undefined);

/**
 * The scene's builders at the time now. An active peer moved at now; withWrites gives the peers' last transcript
 * writes (now for an active one), which end a watch early once the watcher's turn ended after all of them
 */
export function watchScene(now: number, { withWrites = false }: { withWrites?: boolean } = {}) {
  function peersOf(scene: Scene, id: string): PeerLink[] {
    return scene.links
      .flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : []))
      .map((p) => {
        const s = scene.sessions[p];
        const active = s.active ?? false;
        const link: PeerLink = { sessionId: p, name: s.name ?? p, startedAt: s.startedAt, active, lastActiveAt: active ? now : s.lastActiveAt };
        return withWrites ? { ...link, lastWriteAt: active ? now : s.lastWriteAt } : link;
      });
  }

  function watchOf(scene: Scene): SceneWatchLinks {
    const entries = Object.entries(scene.sessions);
    const byView = (v: string) => entries.find(([id]) => viewId(id) === v)?.[1];
    return {
      liveBySessionId: new Map(
        entries.map(([id, s], i) => [id, { pid: s.pid ?? i + 1, sessionId: id, name: s.name, startedAt: s.startedAt } as LiveSession]),
      ),
      viewIdBySessionId: new Map(entries.filter(([, s]) => s.onScreen !== false).map(([id]) => [id, viewId(id)])),
      peerLinksOf: (id) => peersOf(scene, id),
      startedBySessionOf: (v) => {
        const s = byView(v);
        return s !== undefined && startedBySession(s.first, latestTurnOf(s)?.starter?.kind === "typed");
      },
      childOf: (v) => {
        const s = byView(v);
        return s !== undefined && isChildSession(s.first);
      },
      latestTurnOf: (v) => {
        const s = byView(v);
        return s && latestTurnOf(s);
      },
      firstLinkedAt: (a, b) => {
        const i = scene.links.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
        return i < 0 ? undefined : scene.linkTimes?.[i];
      },
    };
  }

  return { watchOf, peersOf };
}
