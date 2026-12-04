// How far the floating window grows so the Garden's birds fit (docs/design/layout.md "Layout"). The direction and the cap at
// the display's visible area are tested on the Rust side (grow_frame in src-tauri/src/garden_grow.rs)
import { describe, expect, test } from "bun:test";
import {
  GARDEN_MIN_HEIGHT_PX,
  gardenFits,
  gardenFitScale,
  gardenGlyphSize,
  MAX_FIT_SCALE,
  gardenDropScale,
  gardenSimulate,
  growStep,
  nextGrowScale,
  nextUnsettled,
  ROUNDING_PX,
  type GardenFit,
  type PlacedGarden,
  bubbleGrowRoom,
  shrinkScale,
  withBubbleReach,
  withBubbleUp,
} from "../src/lib/garden-fit.ts";
import { PLACE_EDGE_PX, PLACE_GAP_PX, placeBoxes, type PlaceBox, type Point } from "../src/lib/garden-place.ts";
import { hashId } from "../src/lib/garden-layout.ts";

// count birds with no blocks (each 120 wide, 87 + icon tall), header and tabs about 80px tall
const fit = (count: number, extra: Partial<GardenFit> = {}): GardenFit => ({
  count,
  boxes: Array.from({ length: count }, () => ({ w: 120, h0: 87, rows: 1 })),
  overflow: false,
  overflowW: 0,
  overflowH: 0,
  gardenW: 318,
  gardenH: 320,
  overheadW: 22,
  overheadH: 80,
  ...extra,
});
const over = (count: number) => fit(count, { overflow: true, overflowW: 120, overflowH: 113 });

describe("gardenGlyphSize", () => {
  test("never below 26px however many birds", () => {
    expect(gardenGlyphSize(300, 220, 40)).toBe(26);
  });
  test("never above 52px", () => {
    expect(gardenGlyphSize(2000, 2000, 1)).toBe(52);
  });
});

describe("gardenFits", () => {
  test("4 birds fit in a 318x320 garden (2 by 2), 5 don't", () => {
    expect(gardenFits(318, 320, fit(4))).toBe(true);
    expect(gardenFits(318, 320, fit(5))).toBe(false);
  });
  test("never below the garden's min-height", () => {
    expect(gardenFits(318, GARDEN_MIN_HEIGHT_PX - 1, fit(1))).toBe(false);
  });
});

describe("gardenFitScale", () => {
  test("nothing overflowed: never grows, even if an estimate would say so (the user's report: sparse birds)", () => {
    expect(gardenFitScale(340, 400, fit(6), 1)).toBe(1);
    expect(gardenFitScale(340, 400, fit(6), 1.3)).toBeLessThanOrEqual(1.3);
  });

  test("birds left, without the actual placement: stays, since nothing checks that a smaller size moves nobody", () => {
    expect(gardenFitScale(340, 400, fit(1), 1.5)).toBe(1.5);
  });

  test("overflow: grows enough for them to fit, and one step less doesn't", () => {
    const f = over(6);
    const s = gardenFitScale(340, 400, f, 1);
    expect(s).toBeGreaterThan(1);
    expect(gardenFits(340 * s - f.overheadW, 400 * s - f.overheadH, f)).toBe(true);
  });

  test("overflow with room in an empty garden: still opens a strip for the bird that had no spot (the others stay)", () => {
    const s = gardenFitScale(340, 400, over(4), 1);
    // A strip as wide as the bird: (120 + gap) / 340 of the width, or as tall: (113 + gap) / 400 of the height
    expect(s).toBeGreaterThanOrEqual(1 + Math.min(132 / 340, 125 / 400) - 1e-9);
    expect(s).toBeLessThan(1.4);
  });

  test("birds that never fit: the upper end (the Rust side caps it at the display)", () => {
    const f = over(1);
    f.boxes = [{ w: 5000, h0: 87, rows: 1 }];
    expect(gardenFitScale(340, 400, f, 1)).toBe(MAX_FIT_SCALE);
  });

  test("an unmeasured window stays at the user's size", () => {
    expect(gardenFitScale(0, 0, over(8))).toBe(1);
  });
});

describe("gardenFitScale with the actual placement (simulate)", () => {
  // A garden that places everything from 400px wide on, and keeps everyone in place from 380px on
  const sim = (w: number) => ({ overflow: w >= 400 ? 0 : 1, moved: w >= 380 ? 0 : 2 });
  const withSim = (overflow: boolean) => ({ ...fit(5, { overflow }), simulate: (w: number) => sim(w) });

  test("overflow: the smallest scale where everything has a spot and nobody moves", () => {
    // 340 * s - 22 - 1 (ROUNDING_PX) >= 400 → s >= 1.2441 → 1.26 on the 0.02 steps
    expect(gardenFitScale(340, 400, withSim(true), 1)).toBe(1.26);
  });

  test("nothing overflowed: never grows; shrinks back only as far as nobody on screen moves", () => {
    expect(gardenFitScale(340, 400, withSim(false), 1)).toBe(1);
    // A garden that places everything from 350px wide on, and keeps everyone in place only from 400px on
    const f = { ...fit(5), simulate: (w: number) => ({ overflow: w >= 350 ? 0 : 1, moved: w >= 400 ? 0 : 2 }) };
    // From 1.5: the smallest s with 340 * s - 22 - 1 >= 400 is 1.2441 → 1.26 on the 0.02 steps (not 1.1, where
    // everything has a spot but 2 birds the user didn't touch would move; the user: 「キャラが消える時に、関係ない
    // キャラも動いてしまってくずれることがある」)
    expect(gardenFitScale(340, 400, f, 1.5)).toBe(1.26);
  });

  test("nothing overflowed and every smaller size moves someone: stays at the current size", () => {
    const f = { ...fit(5), simulate: (w: number) => ({ overflow: 0, moved: w >= 500 ? 0 : 1 }) };
    // 340 * 1.5 - 22 - 1 = 487 < 500: already moves someone at 1.5, so anything smaller would too
    expect(gardenFitScale(340, 400, f, 1.5)).toBe(1.5);
  });
});

describe("nextGrowScale", () => {
  const kept = { scale: 1.34, count: 5, userW: 340, userH: 400 };
  test("the same number of birds needing less: stays at the current size", () => {
    expect(nextGrowScale(kept, 1.26, 5, 340, 400)).toBe(1.34);
  });
  test("the same number of birds needing more: grows at once", () => {
    expect(nextGrowScale(kept, 1.4, 5, 340, 400)).toBe(1.4);
  });
  test("birds left: shrinks to the scale needed now", () => {
    expect(nextGrowScale(kept, 1.1, 4, 340, 400)).toBe(1.1);
  });
  test("birds left and none needed: back to the user's size, not below", () => {
    expect(nextGrowScale(kept, 1, 2, 340, 400)).toBe(1);
  });
  test("birds joined needing more: grows", () => {
    expect(nextGrowScale(kept, 1.5, 6, 340, 400)).toBe(1.5);
  });
  test("nothing applied yet: the needed scale", () => {
    expect(nextGrowScale(null, 1.2, 5, 340, 400)).toBe(1.2);
  });
  test("a different user's size (manual resize): starts over from the needed scale", () => {
    expect(nextGrowScale(kept, 1.1, 5, 300, 350)).toBe(1.1);
  });
});

describe("growStep while growth is held after a manual resize (docs/design/layout.md \"Layout\")", () => {
  // The user resized the window by hand to 749x442 with 9 birds, then dragged a bird right: the drag grew the window and
  // the drop kept it at 1.24 (observed 2026-10-22 16:05:55)
  const user = { width: 749, height: 442 };
  const dropped = { scale: 1.24, count: 9, userW: 749, userH: 442 };
  const base = { active: true, floating: true, held: true, fit: fit(9), user, birdCount: 9, dropScale: undefined };
  test("a drop sends the drop scale", () => {
    const r = growStep({ ...base, kept: null, dropScale: 1.24 });
    expect([r.scale, r.drop]).toEqual([1.24, true]);
    expect(r.kept).toEqual(dropped);
  });
  test("a render after the drop (a bubble changed, no bird left) keeps the dropped size", () => {
    const r = growStep({ ...base, kept: dropped });
    expect([r.scale, r.drop]).toEqual([1.24, false]);
    expect(r.kept).toEqual(dropped);
  });
  test("still held, it doesn't grow for an overflow", () => {
    expect(growStep({ ...base, fit: over(9), kept: null }).scale).toBe(1);
    expect(growStep({ ...base, fit: over(9), kept: dropped }).scale).toBe(1.24);
  });
  test("a bird left, without the actual placement: stays (shrinking is checked to move nobody)", () => {
    expect(growStep({ ...base, birdCount: 8, kept: dropped }).scale).toBe(1.24);
  });
  test("resized by hand again: the user's new size", () => {
    expect(growStep({ ...base, user: { width: 500, height: 441 }, kept: dropped }).scale).toBe(1);
  });
  test("another tab of the floating window keeps the size; the standard window goes back to the user's size", () => {
    const away = growStep({ ...base, active: false, kept: dropped });
    expect([away.scale, away.quiet]).toEqual([1.24, true]);
    expect(growStep({ ...base, active: false, floating: false, kept: dropped }).scale).toBe(1);
  });
});

describe("shrinking back when birds leave, with the actual placement (gardenSimulate)", () => {
  // The user's window is 340x400; header and tabs take 22x80, so the garden is (340s - 22)x(400s - 80) at scale s
  const userW = 340;
  const userH = 400;
  const overheadW = 22;
  const overheadH = 80;
  // As tried by gardenFitScale (ROUNDING_PX smaller than the exact size, for the window's whole pixels)
  const gardenAt = (s: number) => ({ w: userW * s - overheadW - ROUNDING_PX, h: userH * s - overheadH - ROUNDING_PX });
  const bird = (id: string, at: Point): PlaceBox => ({ id, w: 120, h: 113, at });

  /** The Garden after some birds left the window grown to `grown`: those left stay where they were */
  const leftAt = (grown: number, left: PlaceBox[], anchor: Point = { x: 0, y: 0 }) => {
    const g = gardenAt(grown);
    const shown = placeBoxes(left, g.w, g.h);
    expect(shown.overflow).toEqual([]);
    const placed: PlacedGarden = {
      settled: left.map((b) => ({ ...b, at: shown.at.get(b.id) })),
      heightAt: new Map(),
      glyph: 26,
      count: left.length,
      w: g.w,
      h: g.h,
      anchor,
      overflowIds: new Set(),
    };
    const f: GardenFit = {
      ...fit(left.length),
      boxes: left.map(() => ({ w: 120, h0: 87, rows: 1 })),
      gardenW: g.w,
      gardenH: g.h,
      overheadW,
      overheadH,
      simulate: (w, h) => gardenSimulate(placed, w, h),
    };
    return { placed, f };
  };

  const noOverlap = (at: Map<string, Point>, boxes: readonly PlaceBox[], w: number, h: number) => {
    const rects = boxes.map((b) => ({ ...at.get(b.id)!, w: b.w, h: b.h }));
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(PLACE_EDGE_PX);
      expect(r.y).toBeGreaterThanOrEqual(PLACE_EDGE_PX);
      expect(r.x + r.w).toBeLessThanOrEqual(w - PLACE_EDGE_PX + 1e-9);
      expect(r.y + r.h).toBeLessThanOrEqual(h - PLACE_EDGE_PX + 1e-9);
    }
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const apart =
          a.x + a.w + PLACE_GAP_PX <= b.x + 1e-9 ||
          b.x + b.w + PLACE_GAP_PX <= a.x + 1e-9 ||
          a.y + a.h + PLACE_GAP_PX <= b.y + 1e-9 ||
          b.y + b.h + PLACE_GAP_PX <= a.y + 1e-9;
        expect(apart).toBe(true);
      }
  };

  test("shrinks to the smallest size above the user's at which the 6 left keep their place; one step less doesn't", () => {
    // Grown to 1.8 (590x640 garden); 6 birds left, spread over its top-left 460x493
    const left = [
      bird("a", { x: 4, y: 4 }),
      bird("b", { x: 200, y: 4 }),
      bird("c", { x: 340, y: 4 }),
      bird("d", { x: 4, y: 300 }),
      bird("e", { x: 200, y: 300 }),
      bird("f", { x: 340, y: 380 }),
    ];
    const { placed, f } = leftAt(1.8, left);
    const s = gardenFitScale(userW, userH, f, 1.8);
    expect(s).toBeGreaterThan(1);
    expect(s).toBeLessThan(1.8);
    const g = gardenAt(s);
    const r = gardenSimulate(placed, g.w, g.h);
    expect(r.overflow).toBe(0);
    expect(r.moved).toBe(0);
    noOverlap(r.at, r.tried, g.w, g.h);
    const less = gardenAt(s - 0.02);
    expect(gardenSimulate(placed, less.w, less.h).moved).toBeGreaterThan(0);
    // The window takes whole pixels: rounded down, they still all keep their place
    const shown = gardenSimulate(placed, Math.floor(userW * s) - overheadW, Math.floor(userH * s) - overheadH);
    expect(shown.overflow).toBe(0);
    expect(shown.moved).toBe(0);
  });

  test("never below the user's size, even when the birds left would fit in less", () => {
    const { f } = leftAt(1.6, [bird("a", { x: 100, y: 100 })]);
    expect(gardenFitScale(userW, userH, f, 1.6)).toBe(1);
  });

  // Grown to 1.6 (522x560 garden): a and b fit in the user's 318x320 garden, c sticks out on the right, d at the bottom
  const sticking = [
    bird("a", { x: 4, y: 4 }),
    bird("b", { x: 136, y: 4 }),
    bird("c", { x: 300, y: 4 }),
    bird("d", { x: 4, y: 360 }),
  ];

  test("birds left: shrinks only as far as the birds left keep their place on screen; nobody moves", () => {
    // Before the fix it shrank to the user's size, where all 4 still get a spot, and moved c and d (the user:
    // 「キャラが消える時に、関係ないキャラも動いてしまってくずれることがある」)
    const { placed, f } = leftAt(1.6, sticking);
    const s = gardenFitScale(userW, userH, f, 1.6);
    expect(s).toBeGreaterThan(1);
    expect(s).toBeLessThan(1.6);
    const g = gardenAt(s);
    const r = gardenSimulate(placed, g.w, g.h);
    expect(r.overflow).toBe(0);
    expect(r.moved).toBe(0);
    for (const b of sticking) expect(r.at.get(b.id)).toEqual(b.at);
    // As small as that allows: one step less, c or d would have to move
    const less = gardenAt(s - 0.02);
    expect(gardenSimulate(placed, less.w, less.h).moved).toBeGreaterThan(0);
  });

  test("a manual shrink still moves the birds that stick out, to the nearest free spot; the others keep their place", () => {
    // The user resized the window back to their size: the garden places them at that size (the same placement)
    const { placed } = leftAt(1.6, sticking);
    const g = gardenAt(1);
    const r = gardenSimulate(placed, g.w, g.h);
    expect(r.overflow).toBe(0);
    noOverlap(r.at, r.tried, g.w, g.h);
    expect(r.at.get("a")).toEqual({ x: 4, y: 4 });
    expect(r.at.get("b")).toEqual({ x: 136, y: 4 });
    // c and d moved into the free room below a and b (noOverlap above: inside the garden, apart from the others)
    expect(r.at.get("c")).not.toEqual({ x: 300, y: 4 });
    expect(r.at.get("d")).not.toEqual({ x: 4, y: 360 });
    expect(r.at.get("c")!.y).toBeGreaterThan(4);
    expect(r.at.get("d")!.y).toBeLessThan(360);
  });

  test("a window that grew left shrinks toward its right edge: the birds keep their place on screen", () => {
    // Anchor x = 1: the right edge stays put, so the garden's left edge moves right by the width it loses
    const left = [bird("a", { x: 396, y: 4 }), bird("b", { x: 264, y: 4 })];
    const { placed, f } = leftAt(1.6, left, { x: 1, y: 0 });
    const s = gardenFitScale(userW, userH, f, 1.6);
    expect(s).toBe(1);
    const g = gardenAt(s);
    const r = gardenSimulate(placed, g.w, g.h);
    const lost = gardenAt(1.6).w - g.w;
    expect(r.at.get("a")).toEqual({ x: 396 - lost, y: 4 });
    expect(r.at.get("b")).toEqual({ x: 264 - lost, y: 4 });
  });

  test("the anchor is read when a size is tried, so one fetched after the placement is the one used", () => {
    const anchor = { x: 0, y: 0 };
    const { placed } = leftAt(1.6, [bird("a", { x: 396, y: 4 })], anchor);
    Object.assign(anchor, { x: 1, y: 0 });
    const g = gardenAt(1);
    const lost = gardenAt(1.6).w - g.w;
    expect(gardenSimulate(placed, g.w, g.h).at.get("a")).toEqual({ x: 396 - lost, y: 4 });
  });

  // Every way the window shrinks by itself goes through growStep, and none of them moves a bird on screen (the user:
  // 「てかウィンドウを自動で縮めるときに鳥がうごくのがもんだいなのはわかってるか？」). Grown to 1.6 with c and d outside the
  // user's garden, as after dragging them out and dropping them there
  const user = { width: userW, height: userH };
  const step = (over: Partial<Parameters<typeof growStep>[0]>) => {
    const { f } = leftAt(1.6, sticking);
    return growStep({
      active: true,
      floating: true,
      held: false,
      fit: f,
      user,
      birdCount: 4,
      kept: null,
      dropScale: undefined,
      ...over,
    });
  };
  const nobodyMoves = (scale: number) => {
    const { placed } = leftAt(1.6, sticking);
    const g = gardenAt(scale);
    const r = gardenSimulate(placed, g.w, g.h);
    expect(r.overflow).toBe(0);
    for (const b of sticking) expect(r.at.get(b.id)).toEqual(b.at);
  };
  const grown = { scale: 1.6, count: 5, userW, userH };

  describe("automatic shrinking never moves a bird (growStep)", () => {
    test("a bird left", () => {
      const r = step({ kept: grown });
      expect(r.scale).toBeLessThan(1.6);
      nobodyMoves(r.scale);
    });
    test("a bird left while held after a manual resize", () => {
      const r = step({ held: true, kept: grown });
      expect(r.scale).toBeLessThan(1.6);
      nobodyMoves(r.scale);
    });
    test("a render while held, no bird left (a bubble changed)", () => {
      const r = step({ held: true, kept: { ...grown, count: 4 } });
      expect(r.scale).toBe(1.6);
      nobodyMoves(r.scale);
    });
    test("a drop", () => {
      const { f } = leftAt(1.6, sticking);
      const r = step({ kept: { ...grown, count: 4 }, dropScale: gardenDropScale(userW, userH, f) });
      expect(r.drop).toBe(true);
      expect(r.scale).toBeLessThan(1.6);
      nobodyMoves(r.scale);
    });
    test("a drop while held", () => {
      const { f } = leftAt(1.6, sticking);
      const r = step({ held: true, kept: { ...grown, count: 4 }, dropScale: gardenDropScale(userW, userH, f) });
      expect(r.drop).toBe(true);
      nobodyMoves(r.scale);
    });
    test("moving to another tab of the floating window keeps the size, and coming back to the Garden moves no bird", () => {
      const kept = { ...grown, count: 4 };
      const away = step({ active: false, fit: null, kept });
      expect(away.quiet).toBe(true);
      expect(away.kept).toEqual(kept);
      const back = step({ kept: away.kept });
      expect(back.scale).toBe(1.6);
      nobodyMoves(back.scale);
    });
    test("the standard window goes back to the user's size, as before", () => {
      const r = step({ active: false, floating: false, fit: null, kept: grown });
      expect([r.scale, r.kept]).toEqual([1, null]);
    });
    test("a page reload while grown works out the growth from the measured garden and asks for nothing", () => {
      const r = step({ kept: null });
      expect(r.quiet).toBe(true);
      expect(r.scale).toBeGreaterThan(1.59);
      nobodyMoves(r.scale);
      // A bird leaving afterwards shrinks only as far as nobody moves
      const left = step({ kept: r.kept, birdCount: 3 });
      expect(left.scale).toBeLessThan(r.scale);
      nobodyMoves(left.scale);
    });
    test("right after a page reload, before the birds are loaded (no fit yet), it asks for nothing", () => {
      expect(step({ fit: null, birdCount: 0, kept: null }).quiet).toBe(true);
      // Every bird left a grown window: back to the user's size (nobody is left to move)
      expect(step({ fit: null, birdCount: 0, kept: grown })).toMatchObject({ scale: 1, kept: null, quiet: false });
    });
    test("a page reload while held works out the growth too", () => {
      const r = step({ held: true, kept: null });
      expect(r.quiet).toBe(true);
      expect(r.scale).toBeGreaterThan(1.59);
    });
    test("a bird left, without the actual placement to check with: it doesn't shrink", () => {
      const { f } = leftAt(1.6, sticking);
      const r = step({ fit: { ...f, simulate: undefined }, kept: grown });
      expect(r.scale).toBe(1.6);
    });
  });

  test("other changes than birds leaving don't shrink it (bubbles and status lines come and go)", () => {
    const kept = { scale: 1.6, count: 4, userW, userH };
    expect(nextGrowScale(kept, 1, 4, userW, userH)).toBe(1.6);
    expect(nextGrowScale(kept, 1, 3, userW, userH)).toBe(1);
  });
});

// docs/design/layout.md "Layout": "On screen" means shown in a settled place. Reproduces what was seen in the verify build: at
// launch, a watch block and 8 birds were first placed in the user's small garden (375×361, user's window 421×482), the
// window grew, and they were kept at those places shifted to stay on screen, which split the free space; the window
// stopped at the display's height (634×726, garden 588×605) with 5 of them overlapping
describe("birds first placed in a render that asks the window to grow are placed again after it grows", () => {
  const userW = 421;
  const userH = 482;
  const overheadW = 46;
  const overheadH = 121;
  const ids = ["concierge", "mock/extra/0", "mock/extra/1", "mock/extra/2", "mock/extra/3", "mock/extra/4", "mock/extra/5", "mock/watch/blog"];
  // A watch block of 2×2 birds (280×278) and birds 180×113 (the footprint was the widest bubble's width then), placed
  // as new ones: the block from the top-left, the birds in seeded grid cells (the same order as garden.tsx)
  const asNew = (): PlaceBox[] => [
    { id: "mock/watch/parent", w: 280, h: 278, want: { x: PLACE_EDGE_PX, y: PLACE_EDGE_PX } },
    ...ids.map((id) => ({ id, w: 180, h: 113, seed: hashId(id) })),
  ];
  const small = { w: userW - overheadW, h: userH - overheadH };
  const first = placeBoxes(asNew(), small.w, small.h);
  const overflowIds = new Set(first.overflow);
  // As the Garden passes it for trying other sizes; the window grows away from the display's top and right edges
  const placed = (fresh: boolean): PlacedGarden => ({
    settled: fresh
      ? asNew()
      : asNew().map((b) => {
          const at = first.at.get(b.id)!;
          return overflowIds.has(b.id) ? { id: b.id, w: b.w, h: b.h, want: at } : { id: b.id, w: b.w, h: b.h, at };
        }),
    heightAt: new Map(),
    glyph: 26,
    count: 12,
    w: small.w,
    h: small.h,
    anchor: { x: 1, y: 0.5 },
    overflowIds,
    fresh: fresh ? new Set(asNew().map((b) => b.id)) : undefined,
  });
  const fitOf = (p: PlacedGarden): GardenFit => ({
    count: 12,
    boxes: [],
    overflow: true,
    overflowW: 180,
    overflowH: 113,
    gardenW: small.w,
    gardenH: small.h,
    overheadW,
    overheadH,
    simulate: (w, h) => gardenSimulate(p, w, h),
  });
  // The display's visible height (726) is where the window stops
  const cap = 726 / userH;

  test("they don't all get a spot in the small garden, which asks the window to grow", () => {
    expect(first.overflow.length).toBeGreaterThan(0);
  });

  test("kept at their first places (before): 588×605 leaves some overlapping and the window would need more than the display", () => {
    expect(gardenSimulate(placed(false), 588, 605).overflow).toBeGreaterThan(0);
    expect(gardenFitScale(userW, userH, fitOf(placed(false)))).toBeGreaterThan(cap);
  });

  test("placed again like new ones (after): everything gets a spot at about 632×723, within the display", () => {
    const s = gardenFitScale(userW, userH, fitOf(placed(true)));
    expect(s).toBeLessThanOrEqual(cap);
    expect(Math.round(userW * s)).toBeLessThanOrEqual(634);
    expect(gardenSimulate(placed(true), userW * s - overheadW - ROUNDING_PX, userH * s - overheadH - ROUNDING_PX).overflow).toBe(0);
    expect(gardenSimulate(placed(true), 632 - overheadW, 723 - overheadH).overflow).toBe(0);
  });
});

// docs/design/layout.md "Layout": a bird or block the user dragged stays where it was dropped until dragged again. One that
// was not settled yet (first placed in a render that asked the window to grow) is placed again when the garden changes
// size, unless the user dropped it in between
describe("a dragged bird that was not settled stays where it was dropped when the window grows", () => {
  const live = ["a", "b", "c"];

  test("not settled and not dragged: still not settled, so it is placed again after the window grows", () => {
    expect([...nextUnsettled(["a", "b"], live, [], new Set(), false)].sort()).toEqual(["a", "b"]);
  });

  test("not settled and dropped in this render: no longer unsettled (before the fix it stayed in)", () => {
    const unsettled = nextUnsettled(["a", "b"], live, [], new Set(["a"]), false);
    expect(unsettled.has("a")).toBe(false);
    expect(unsettled.has("b")).toBe(true);
  });

  test("first placed in this render and dropped: not unsettled either", () => {
    expect([...nextUnsettled([], live, ["a", "c"], new Set(["c"]), false)]).toEqual(["a"]);
  });

  test("the window grew and the dropped one is not among the unsettled, so it is not placed again", () => {
    const unsettled = nextUnsettled(["a", "b"], live, [], new Set(["a"]), false);
    const replace = (id: string) => unsettled.has(id); // garden.tsx: replaceAll && kept.unsettled.has(id)
    expect(replace("a")).toBe(false);
    expect(replace("b")).toBe(true);
  });
});

// A bubble below its bird that reaches past the garden's bottom (docs/design/layout.md "Layout"): the window grows until it
// fits, like for a bird without a spot, and never shrinks back to cut it
describe("the window grows for a bubble past the garden's bottom (withBubbleReach)", () => {
  const userW = 340;
  const userH = 400;
  // Every bird has a spot at any size; the garden at scale s is 400s - 80 tall (320 at the user's size)
  const placedOk = { ...fit(4), gardenH: 320, simulate: () => ({ overflow: 0, moved: 0 }) };
  const gardenAt = (s: number) => userH * s - 80 - ROUNDING_PX;

  test("a bubble reaching 400px down a 320px garden grows the window just enough (the top edge stays)", () => {
    const f = withBubbleReach(placedOk, 400, 320, { x: 0, y: 0 });
    expect(f.overflow).toBe(true);
    const s = gardenFitScale(userW, userH, f, 1);
    expect(gardenAt(s)).toBeGreaterThanOrEqual(400);
    expect(gardenAt(s - 0.02)).toBeLessThan(400);
  });

  test("grown for it, the window doesn't shrink back to cut it when a bird leaves, nor further than the bubble needs", () => {
    const f = withBubbleReach(placedOk, 400, 320, { x: 0, y: 0 });
    const s = shrinkScale(userW, userH, f, 1.6);
    expect(gardenAt(s)).toBeGreaterThanOrEqual(400);
    expect(gardenAt(s - 0.02)).toBeLessThan(400);
    // Without the bubble it would go back to the user's size
    expect(shrinkScale(userW, userH, placedOk, 1.6)).toBe(1);
  });

  test("growing around the middle gives the bubble half the growth", () => {
    // The garden's bottom moves down by half of what it grows: 320 + (g - 320) / 2 reaches 400 (within 0.5px)
    const s = gardenFitScale(userW, userH, withBubbleReach(placedOk, 400, 320, { x: 0, y: 0.5 }), 1);
    expect(320 + (gardenAt(s) - 320) / 2).toBeGreaterThanOrEqual(399.5);
    expect(320 + (gardenAt(s - 0.02) - 320) / 2).toBeLessThan(399.5);
  });

  test("a bubble that already fits asks for nothing", () => {
    const f = withBubbleReach(placedOk, 300, 320, { x: 0, y: 0 });
    expect(f.overflow).toBe(false);
    expect(gardenFitScale(userW, userH, f, 1)).toBe(1);
  });
});

describe("how far the garden can reach down and up by growing the window (bubbleGrowRoom)", () => {
  const user = { width: 340, height: 400 };
  const f = { ...fit(4), gardenH: 320, overheadH: 80 };
  const area = { width: 1440, height: 800 };
  test("growing downward: the garden at the largest scale the display's visible area allows", () => {
    // 1440x800 visible: the scale is capped at 2 by the height (800 / 400), so the garden can reach 800 - 80 = 720
    expect(bubbleGrowRoom(user, f, 0, area, 0)).toEqual({ h: 720, up: 0, upAlone: true });
  });
  test("a window in the display's upper part still grows up for a bubble, by itself, as far as the room above it", () => {
    // 120px between the window's top and the visible area's top: the scale doesn't give it (the top edge stays), the
    // bubble's own growth does (garden_bubble_grow)
    expect(bubbleGrowRoom(user, f, 0, area, 120)).toEqual({ h: 720, up: 120, upAlone: true });
  });
  test("growing upward (the window in the display's lower part): all of the growth above, nothing below", () => {
    expect(bubbleGrowRoom(user, f, 1, area, 300)).toEqual({ h: 320, up: 400, upAlone: false });
  });
  test("growing around the middle: half of the growth each way", () => {
    expect(bubbleGrowRoom(user, f, 0.5, area, 300)).toEqual({ h: 520, up: 200, upAlone: false });
  });
});

describe("a bubble past the garden's top in a window in the display's upper part (withBubbleUp)", () => {
  const placedOk: GardenFit = { ...fit(4), gardenH: 320, simulate: () => ({ overflow: 0, moved: 0 }) };
  test("asks for growing up by itself, not for a larger scale (which would only grow the window down)", () => {
    const f = withBubbleUp(placedOk, undefined, 320, { x: 0, y: 0 }, 5.1, { h: 720, up: 120, upAlone: true });
    expect(f.overflow).toBe(false);
    expect(f.simulate!(318, 320).overflow).toBe(0);
    expect(f.growUp).toBe(5.1);
    expect(gardenFitScale(340, 400, f, 1)).toBe(1);
  });
  test("a window in the lower part or the middle grows up by the scale as before", () => {
    const f = withBubbleUp(placedOk, undefined, 320, { x: 0, y: 1 }, 40, { h: 320, up: 400, upAlone: false });
    expect(f.overflow).toBe(true);
    expect(f.growUp).toBeUndefined();
  });
  test("a bubble below past the bottom still grows the window down by the scale", () => {
    const f = withBubbleUp(placedOk, 400, 320, { x: 0, y: 0 }, 5.1, { h: 720, up: 120, upAlone: true });
    expect(f.overflow).toBe(true);
    expect(f.growUp).toBe(5.1);
  });
});

describe("the window grows upward for a bubble above its bird past the garden's top (withBubbleReach)", () => {
  const userW = 340;
  const userH = 400;
  const placedOk = { ...fit(4), gardenH: 320, simulate: () => ({ overflow: 0, moved: 0 }) };
  const gardenAt = (s: number) => userH * s - 80 - ROUNDING_PX;
  test("a bubble 40px past the top grows the window just enough, the bottom edge staying (anchor y 1)", () => {
    const f = withBubbleReach(placedOk, undefined, 320, { x: 0, y: 1 }, 40);
    expect(f.overflow).toBe(true);
    const s = gardenFitScale(userW, userH, f, 1);
    expect(gardenAt(s) - 320).toBeGreaterThanOrEqual(39.5);
    expect(gardenAt(s - 0.02) - 320).toBeLessThan(39.5);
  });
  test("grown for it, the window doesn't shrink back to cut it", () => {
    const f = withBubbleReach(placedOk, undefined, 320, { x: 0, y: 1 }, 40);
    expect(gardenAt(shrinkScale(userW, userH, f, 1.6)) - 320).toBeGreaterThanOrEqual(39.5);
  });
  test("growing around the middle, the top gets half the growth", () => {
    const s = gardenFitScale(userW, userH, withBubbleReach(placedOk, undefined, 320, { x: 0, y: 0.5 }, 40), 1);
    expect((gardenAt(s) - 320) / 2).toBeGreaterThanOrEqual(39.5);
  });
});
