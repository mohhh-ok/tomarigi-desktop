// Stacking of the garden's birds and bubbles (docs/design/layout.md "Layout"). Bubbles are in one layer above every bird
// (.garden-bubble-layer), newer turns on top. A bird the user dragged comes in front instead: its node goes above the
// bubble layer and its bubble out of the layer, just above its node, the last dragged frontmost; while dragged, above
// all of them. Pure computation (no DOM access)

// z-index of .garden-bubble-layer in styles/speech-bubble.css
export const BUBBLE_LAYER_Z = 2000;
// Dragged-and-dropped birds, above the bubble layer: node and bubble take two steps per rank
const FRONT_Z = 3000;
// A bird being dragged, above every dropped one
const DRAGGING_Z = 100_000;

export interface GardenStack {
  /** z-index of the bird's node */
  node: number;
  /** z-index of its bubble's anchor: inside the bubble layer, or beside it in the garden */
  bubble: number;
  bubbleInLayer: boolean;
  /** In front of the other birds and bubbles (dragged or dropped by the user): its name and status lines get a backing
      so they stay readable over a bubble (.garden-node.in-front in styles/garden.css) */
  inFront: boolean;
}

/** front: the bird's rank among dropped ones (frontRanks in lib/garden-layout.ts); bubbleOrder: among bubbles by turn */
export function gardenStack(args: { dragging: boolean; front?: number; bubbleOrder?: number }): GardenStack {
  const { dragging, front, bubbleOrder } = args;
  if (dragging) return { node: DRAGGING_Z, bubble: DRAGGING_Z + 1, bubbleInLayer: false, inFront: true };
  if (front !== undefined) {
    return { node: FRONT_Z + 2 * front, bubble: FRONT_Z + 2 * front + 1, bubbleInLayer: false, inFront: true };
  }
  return { node: bubbleOrder ?? 0, bubble: bubbleOrder ?? 0, bubbleInLayer: true, inFront: false };
}

/** Each bubble's rank among bubbles, for gardenStack's bubbleOrder: birds whose turn ended more recently (smaller
    sinceMs) on top; the concierge, whose sinceMs is -1, above every session bird. hasBubble says which birds have one:
    not only those with a text, as the concierge's bubble with only report lines has none */
export function bubbleOrders<T extends { id: string; sinceMs: number }>(
  birds: T[],
  hasBubble: (bird: T) => boolean,
): Map<string, number> {
  return new Map(
    birds
      .filter(hasBubble)
      .sort((a, b) => b.sinceMs - a.sinceMs)
      .map((b, i) => [b.id, i + 1] as const),
  );
}
