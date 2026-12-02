// The concierge's watch link is the parent that started a session (docs/design/concierge.md "The watch link"), not the
// first-started session of its linked group that orders Perch. Each scene reads the links as a scan does
// (takenOverWorld over a stand-in for resolveWatchLinks), picks the parent as buildViews does (watchParentOf), and sends
// the views as conciergePayloadNow sends them
import { describe, expect, test } from "bun:test";
import type { SessionView } from "../src/lib/session-types.ts";
import {
  askSentToParent,
  peersWatchedBy,
  startersOf,
  takenOverByParent,
  takenOverWorld,
  watchParentOf,
} from "../src/lib/watching.ts";
import { conciergePayloadNow } from "../src/perch/use-concierge.ts";
import { orderByWatchLinks } from "../src/perch/watch-links.ts";
import { DESKTOP_CHILD, DESKTOP_USER, viewId, watchScene, type Scene } from "./helpers/watch-scene.ts";

const NOW = 10_000_000;
const { watchOf, peersOf } = watchScene(NOW);

const parentOf = (scene: Scene, id: string) => watchParentOf(id, takenOverWorld(watchOf(scene)));

/** The views buildViews makes of the scene, as far as the concierge's watch link reads them */
function viewsOf(scene: Scene, states: Record<string, SessionView["state"]> = {}): SessionView[] {
  return Object.entries(scene.sessions).map(([id, s]) => {
    const parent = parentOf(scene, id);
    const peers = peersOf(scene, id).map((p) => ({ ...p, viewId: viewId(p.sessionId) }));
    return {
      id: viewId(id),
      project: id,
      slug: id,
      state: states[id] ?? "done",
      sinceMs: 1_000,
      startedAt: s.startedAt,
      ...(peers.length > 0 && { peers }),
      ...(parent && { watchParent: viewId(parent) }),
    };
  });
}

// app-p started four children; the user's own app-u session, 45 seconds older than app-p, later sent
// messages to one of them
const cluster: Scene = {
  sessions: {
    "app-u": { startedAt: 741_862, first: DESKTOP_USER, name: "app-u" },
    "app-p": { startedAt: 786_645, first: DESKTOP_USER, name: "app-p" },
    "app-a": { startedAt: 858_100, first: DESKTOP_CHILD, name: "app-a" },
    "app-b": { startedAt: 858_330, first: DESKTOP_CHILD, name: "app-b" },
    "app-c": { startedAt: 858_500, first: DESKTOP_CHILD, name: "app-c" },
    "app-d": { startedAt: 858_700, first: DESKTOP_CHILD, name: "app-d" },
  },
  links: [
    ["app-p", "app-a"],
    ["app-p", "app-b"],
    ["app-p", "app-c"],
    ["app-p", "app-d"],
    ["app-u", "app-b"],
  ],
  linkTimes: [860_000, 860_100, 860_200, 860_300, 1_100_000],
};

describe("the parent the watch link names", () => {
  test("the user's session that messaged someone else's child is no one's parent; app-p is its children's", () => {
    expect(Object.keys(cluster.sessions).map((id) => [id, parentOf(cluster, id)])).toEqual([
      ["app-u", undefined],
      ["app-p", undefined],
      ["app-a", "app-p"],
      ["app-b", "app-p"],
      ["app-c", "app-p"],
      ["app-d", "app-p"],
    ]);
  });

  test("the concierge gets app-p as the parent and app-u with no link, unlike Perch's order", () => {
    const views = viewsOf(cluster, { "app-b": "working" });
    const { parentOf: perchParent } = orderByWatchLinks(views);
    expect(perchParent.get(viewId("app-p"))?.id).toBe(viewId("app-u"));
    const payload = conciergePayloadNow(views, [], () => "claude");
    const byId = new Map(payload.sessions.map((s) => [s.id, s]));
    expect(byId.get(viewId("app-u"))).not.toHaveProperty("watch_parent");
    expect(byId.get(viewId("app-u"))).not.toHaveProperty("watch_children");
    expect(byId.get(viewId("app-p"))).not.toHaveProperty("watch_parent");
    expect(byId.get(viewId("app-p"))?.watch_children).toEqual(["app-a", "app-b", "app-c", "app-d"].map(viewId));
    expect(byId.get(viewId("app-b"))?.watch_parent).toBe(viewId("app-p"));
    expect(byId.get(viewId("app-a"))).toMatchObject({ watch_parent: viewId("app-p"), result_reached_parent: expect.any(Boolean) });
  });

  test("first links unknown: the parent started last, closest to the child", () => {
    expect(parentOf({ ...cluster, linkTimes: undefined }, "app-b")).toBe("app-p");
  });

  test("the other parent linked first: it is the one", () => {
    expect(parentOf({ ...cluster, linkTimes: [860_000, 870_000, 860_200, 860_300, 865_000] }, "app-b")).toBe("app-u");
  });

  test("a child linked only to its siblings (its parent closed) has none", () => {
    const scene: Scene = {
      sessions: { a: { startedAt: 200, first: DESKTOP_CHILD }, b: { startedAt: 300, first: DESKTOP_CHILD } },
      links: [["a", "b"]],
    };
    expect(parentOf(scene, "a")).toBeUndefined();
    expect(parentOf(scene, "b")).toBeUndefined();
  });

  test("a child the user typed in has none: its results go to the user", () => {
    const scene: Scene = {
      sessions: { p: { startedAt: 100, first: DESKTOP_USER }, c: { startedAt: 200, first: DESKTOP_CHILD, typed: true } },
      links: [["p", "c"]],
    };
    expect(parentOf(scene, "c")).toBeUndefined();
  });

  test("the takeover, the sends to the parent and the starter count the same one parent", () => {
    // app-b's latest turn was started by app-p's message
    const scene: Scene = {
      ...cluster,
      sessions: { ...cluster.sessions, "app-b": { ...cluster.sessions["app-b"], turn: { starter: { kind: "peer", name: "app-p" }, peers: [] } } },
    };
    const world = takenOverWorld(watchOf(scene));
    expect(takenOverByParent("app-b", world)).toBe(true);
    expect(askSentToParent("app-b", ["app-u"], world)).toBe(false);
    expect(askSentToParent("app-b", ["app-p"], world)).toBe(true);
    expect([...startersOf("app-b", world)]).toEqual(["app-p"]);
    expect(peersWatchedBy("app-u", peersOf(scene, "app-u"), world).map((p) => p.sessionId)).toEqual([]);
    expect(peersWatchedBy("app-p", peersOf(scene, "app-p"), world).map((p) => p.sessionId)).toContain("app-b");
    expect(peersWatchedBy("app-b", peersOf(scene, "app-b"), world).map((p) => p.sessionId)).not.toContain("app-p");
  });

  test("a child with one parent: that parent", () => {
    const scene: Scene = {
      sessions: { p: { startedAt: 100, first: DESKTOP_USER }, c: { startedAt: 200, first: DESKTOP_CHILD } },
      links: [["p", "c"]],
    };
    expect(parentOf(scene, "c")).toBe("p");
    expect(parentOf(scene, "p")).toBeUndefined();
  });
});
