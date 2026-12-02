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

// desk-95 started four daily children; the user's own tokyoaic session, 45 seconds older than desk-95, later sent
// messages to one of them
const cluster: Scene = {
  sessions: {
    tokyoaic: { startedAt: 741_862, first: DESKTOP_USER, name: "tokyoaic" },
    desk: { startedAt: 786_645, first: DESKTOP_USER, name: "desk" },
    yokai: { startedAt: 858_100, first: DESKTOP_CHILD, name: "yokai" },
    daily: { startedAt: 858_330, first: DESKTOP_CHILD, name: "daily" },
    clips: { startedAt: 858_500, first: DESKTOP_CHILD, name: "clips" },
    deps: { startedAt: 858_700, first: DESKTOP_CHILD, name: "deps" },
  },
  links: [
    ["desk", "yokai"],
    ["desk", "daily"],
    ["desk", "clips"],
    ["desk", "deps"],
    ["tokyoaic", "daily"],
  ],
  linkTimes: [860_000, 860_100, 860_200, 860_300, 1_100_000],
};

describe("the parent the watch link names", () => {
  test("the user's session that messaged someone else's child is no one's parent; desk is its children's", () => {
    expect(Object.keys(cluster.sessions).map((id) => [id, parentOf(cluster, id)])).toEqual([
      ["tokyoaic", undefined],
      ["desk", undefined],
      ["yokai", "desk"],
      ["daily", "desk"],
      ["clips", "desk"],
      ["deps", "desk"],
    ]);
  });

  test("the concierge gets desk as the parent and tokyoaic with no link, unlike Perch's order", () => {
    const views = viewsOf(cluster, { daily: "working" });
    const { parentOf: perchParent } = orderByWatchLinks(views);
    expect(perchParent.get(viewId("desk"))?.id).toBe(viewId("tokyoaic"));
    const payload = conciergePayloadNow(views, [], () => "claude");
    const byId = new Map(payload.sessions.map((s) => [s.id, s]));
    expect(byId.get(viewId("tokyoaic"))).not.toHaveProperty("watch_parent");
    expect(byId.get(viewId("tokyoaic"))).not.toHaveProperty("watch_children");
    expect(byId.get(viewId("desk"))).not.toHaveProperty("watch_parent");
    expect(byId.get(viewId("desk"))?.watch_children).toEqual(["yokai", "daily", "clips", "deps"].map(viewId));
    expect(byId.get(viewId("daily"))?.watch_parent).toBe(viewId("desk"));
    expect(byId.get(viewId("yokai"))).toMatchObject({ watch_parent: viewId("desk"), result_reached_parent: expect.any(Boolean) });
  });

  test("first links unknown: the parent started last, closest to the child", () => {
    expect(parentOf({ ...cluster, linkTimes: undefined }, "daily")).toBe("desk");
  });

  test("the other parent linked first: it is the one", () => {
    expect(parentOf({ ...cluster, linkTimes: [860_000, 870_000, 860_200, 860_300, 865_000] }, "daily")).toBe("tokyoaic");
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
    // daily's latest turn was started by desk's message
    const scene: Scene = {
      ...cluster,
      sessions: { ...cluster.sessions, daily: { ...cluster.sessions.daily, turn: { starter: { kind: "peer", name: "desk" }, peers: [] } } },
    };
    const world = takenOverWorld(watchOf(scene));
    expect(takenOverByParent("daily", world)).toBe(true);
    expect(askSentToParent("daily", ["tokyoaic"], world)).toBe(false);
    expect(askSentToParent("daily", ["desk"], world)).toBe(true);
    expect([...startersOf("daily", world)]).toEqual(["desk"]);
    expect(peersWatchedBy("tokyoaic", peersOf(scene, "tokyoaic"), world).map((p) => p.sessionId)).toEqual([]);
    expect(peersWatchedBy("desk", peersOf(scene, "desk"), world).map((p) => p.sessionId)).toContain("daily");
    expect(peersWatchedBy("daily", peersOf(scene, "daily"), world).map((p) => p.sessionId)).not.toContain("desk");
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
