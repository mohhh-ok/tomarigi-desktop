// Watching reaches down a chain of sessions (docs/design/watching.md "Watching reaches down a chain of sessions"): a session
// is watching while any session down the chain it watches moves, however deep, without the grace periods stacking per level.
// Each scene reads the links as a scan does (takenOverWorld over a stand-in for resolveWatchLinks) and calls what buildViews
// in lib/sessions.ts calls: peersWatchedBy, chainedMotion, watchingCount, sessionContinuing and peerHoldChicks
import { describe, expect, test } from "bun:test";
import type { LiveSession, PeerLink } from "../src/lib/session-types.ts";
import type { WatchLinks } from "../src/lib/session-watch.ts";
import { sessionContinuing } from "../src/lib/turn-verdict.ts";
import {
  chainedMotion,
  isChildSession,
  peerHoldChicks,
  peersWatchedBy,
  startedBySession,
  takenOverWorld,
  WATCH_GRACE_MS,
  watchingCount,
  type FirstPrompt,
} from "../src/lib/watching.ts";

const SEC = 1000;
const MIN = 60 * SEC;
const NOW = 1_000 * MIN;
const AT = "2026-01-01T00:00:00.000Z";
const DESKTOP_CHILD: FirstPrompt = { turnOrigin: "sdk", namedAtLaunch: false, at: AT };
const DESKTOP_USER: FirstPrompt = { turnOrigin: "human", namedAtLaunch: false, at: AT };

interface Session {
  startedAt: number;
  first: FirstPrompt;
  active?: boolean;
  lastActiveAt?: number;
  lastWriteAt?: number;
}
type Scene = { sessions: Record<string, Session>; links: [string, string][] };

const viewId = (id: string) => `root/${id}.jsonl`;

function watchOf(scene: Scene): Pick<WatchLinks, "liveBySessionId" | "viewIdBySessionId" | "peerLinksOf" | "startedBySessionOf" | "childOf" | "latestTurnOf"> {
  const entries = Object.entries(scene.sessions);
  const byView = (v: string) => entries.find(([id]) => viewId(id) === v)?.[1];
  return {
    liveBySessionId: new Map(entries.map(([id, s], i) => [id, { pid: i + 1, sessionId: id, startedAt: s.startedAt } as LiveSession])),
    viewIdBySessionId: new Map(entries.map(([id]) => [id, viewId(id)])),
    peerLinksOf: (id) => peersOf(scene, id),
    startedBySessionOf: (v) => {
      const s = byView(v);
      return s !== undefined && startedBySession(s.first, false);
    },
    childOf: (v) => {
      const s = byView(v);
      return s !== undefined && isChildSession(s.first);
    },
    latestTurnOf: () => undefined,
  };
}

function peersOf(scene: Scene, id: string): PeerLink[] {
  return scene.links
    .flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : []))
    .map((p) => {
      const s = scene.sessions[p];
      const active = s.active ?? false;
      return {
        sessionId: p,
        name: p,
        startedAt: s.startedAt,
        active,
        lastActiveAt: active ? NOW : s.lastActiveAt,
        lastWriteAt: active ? NOW : s.lastWriteAt,
      };
    });
}

/** What buildViews makes of a done session whose turn ended at ownTurnEndedAt, at the time now */
function viewOf(scene: Scene, id: string, ownTurnEndedAt: number, now = NOW) {
  const world = takenOverWorld(watchOf(scene));
  const watchedLinksOf = (sessionId: string) => peersWatchedBy(sessionId, peersOf(scene, sessionId), world);
  const watched = watchedLinksOf(id).map((p) => ({ ...p, ...chainedMotion(p, watchedLinksOf, new Set([id])) }));
  const watching = watchingCount("done", watched, now, ownTurnEndedAt);
  return {
    watching,
    continuing: sessionContinuing(false, watching, now - ownTurnEndedAt).continuing,
    held: peerHoldChicks(watched, () => undefined, now).map((c) => c.state),
  };
}

// The user's main session started C, which started G
const M = { startedAt: 100, first: DESKTOP_USER };
const C = { startedAt: 200, first: DESKTOP_CHILD };
const G = { startedAt: 300, first: DESKTOP_CHILD };
// A session that stopped at t: it counts as moving for 6 seconds after its last write
const stoppedAt = (t: number) => ({ active: false, lastActiveAt: t + 6 * SEC, lastWriteAt: t });

describe("a chain of sessions", () => {
  test("main idle → child idle → grandchild busy: main is watching, continuing, and its done is held", () => {
    const scene: Scene = {
      sessions: { M, C: { ...C, ...stoppedAt(NOW - 20 * MIN) }, G: { ...G, active: true } },
      links: [["M", "C"], ["C", "G"]],
    };
    expect(viewOf(scene, "M", NOW - 25 * MIN)).toEqual({ watching: 1, continuing: true, held: ["working"] });
    expect(viewOf(scene, "C", NOW - 20 * MIN)).toEqual({ watching: 1, continuing: true, held: ["working"] });
  });

  test("before, only the direct link counted: the same scene without the chain read main as done", () => {
    const scene: Scene = {
      sessions: { M, C: { ...C, ...stoppedAt(NOW - 20 * MIN) }, G: { ...G, active: true } },
      links: [["M", "C"], ["C", "G"]],
    };
    const world = takenOverWorld(watchOf(scene));
    expect(watchingCount("done", peersWatchedBy("M", peersOf(scene, "M"), world), NOW, NOW - 25 * MIN)).toBeUndefined();
  });

  test("four levels: main is watching while the great-grandchild moves", () => {
    const scene: Scene = {
      sessions: {
        M,
        C: { ...C, ...stoppedAt(NOW - 30 * MIN) },
        G: { ...G, ...stoppedAt(NOW - 20 * MIN) },
        GG: { startedAt: 400, first: DESKTOP_CHILD, active: true },
      },
      links: [["M", "C"], ["C", "G"], ["G", "GG"]],
    };
    expect(viewOf(scene, "M", NOW - 35 * MIN).watching).toBe(1);
  });

  test("two children, one idle over a moving grandchild and one moving: both count at main's feet", () => {
    const scene: Scene = {
      sessions: { M, C: { ...C, ...stoppedAt(NOW - 20 * MIN) }, C2: { startedAt: 250, first: DESKTOP_CHILD, active: true }, G: { ...G, active: true } },
      links: [["M", "C"], ["M", "C2"], ["C", "G"]],
    };
    expect(viewOf(scene, "M", NOW - 25 * MIN).watching).toBe(2);
  });
});

describe("the grace period doesn't stack per level", () => {
  // The grandchild stopped 2 minutes ago; the child last moved 20 minutes ago, before it handed work to the grandchild
  const scene: Scene = {
    sessions: { M, C: { ...C, ...stoppedAt(NOW - 20 * MIN) }, G: { ...G, ...stoppedAt(NOW - 2 * MIN) } },
    links: [["M", "C"], ["C", "G"]],
  };
  const gMovedAt = NOW - 2 * MIN + 6 * SEC;

  test("the child is in its grace period: main is in its own too (0), not watching a moving one", () => {
    expect(viewOf(scene, "C", NOW - 20 * MIN).watching).toBe(0);
    expect(viewOf(scene, "M", NOW - 25 * MIN).watching).toBe(0);
  });

  test("both leave it 5 minutes after the grandchild last moved, at the same time, not 5 minutes later per level", () => {
    const before = gMovedAt + WATCH_GRACE_MS - SEC;
    const after = gMovedAt + WATCH_GRACE_MS + SEC;
    expect(viewOf(scene, "C", NOW - 20 * MIN, before).watching).toBe(0);
    expect(viewOf(scene, "M", NOW - 25 * MIN, before).watching).toBe(0);
    expect(viewOf(scene, "C", NOW - 20 * MIN, after).watching).toBeUndefined();
    expect(viewOf(scene, "M", NOW - 25 * MIN, after).watching).toBeUndefined();
  });

  test("main finished a turn after the grandchild's last write (it took the report): main is done", () => {
    expect(viewOf(scene, "M", NOW - MIN).watching).toBeUndefined();
  });

  test("a write down the chain not known: main keeps its grace period (the safe side)", () => {
    const unknown: Scene = { ...scene, sessions: { ...scene.sessions, G: { ...G, lastActiveAt: gMovedAt } } };
    expect(viewOf(unknown, "M", NOW - MIN).watching).toBe(0);
  });
});

describe("which sessions the chain goes through", () => {
  test("a child's chain doesn't climb back through the session that started it", () => {
    // M moves (runs other work); C is idle and watches only G, which is stopped long ago
    const scene: Scene = {
      sessions: { M: { ...M, active: true }, C: { ...C, ...stoppedAt(NOW - 20 * MIN) }, G: { ...G, ...stoppedAt(NOW - 30 * MIN) } },
      links: [["M", "C"], ["C", "G"]],
    };
    expect(viewOf(scene, "C", NOW - 20 * MIN).watching).toBeUndefined();
    expect(viewOf(scene, "G", NOW - 30 * MIN).watching).toBeUndefined();
  });

  test("a loop of links (A ↔ B ↔ C ↔ A, none started another) ends, with the right answer", () => {
    const U = (startedAt: number) => ({ startedAt, first: DESKTOP_USER });
    const scene: Scene = {
      sessions: { A: U(100), B: { ...U(200), ...stoppedAt(NOW - 20 * MIN) }, Cx: { ...U(300), active: true } },
      links: [["A", "B"], ["B", "Cx"], ["Cx", "A"]],
    };
    expect(viewOf(scene, "A", NOW - 25 * MIN).watching).toBe(2);
    const still: Scene = { ...scene, sessions: { ...scene.sessions, Cx: { ...U(300), ...stoppedAt(NOW - 30 * MIN) } } };
    expect(viewOf(still, "A", NOW - 10 * MIN).watching).toBeUndefined();
  });
});
