import type { CSSProperties } from "react";
import { t, type MessageName } from "@/lib/i18n";
import type { BirdState } from "@/lib/sessions";
import type { IconSetId } from "@/lib/icon-set-store";
import { DEFAULT_ICON_SET, ICON_SETS } from "./icon-sets";

const LABEL_KEY: Record<BirdState, MessageName> = {
  working: "birdWorkingLabel",
  waiting: "birdWaitingLabel",
  // The name for the state after a turn ends is the same word across the bird state, events, and the sound setting buttons (docs/design/bird-states.md "Bird states")
  done: "eventDoneLabel",
  dozing: "birdDozingLabel",
};

// glyph is kept as an alternative for AX text readout and as a fallback if image loading ever fails.
// The actual display uses img (WebP sprites generated with gpt-image-2). img takes ICON_SETS.birds as its
// source (with the introduction of icon sets, the source of truth for the images was consolidated in
// icon-sets.ts. birds is the default set, so referencing it here still works as before)
export const BIRD: Record<BirdState, { glyph: string; label: string; img: string }> = {
  working: {
    glyph: "🐦",
    label: t(LABEL_KEY.working),
    img: ICON_SETS.birds.working,
  },
  waiting: {
    glyph: "🕊️",
    label: t(LABEL_KEY.waiting),
    img: ICON_SETS.birds.waiting,
  },
  done: {
    glyph: "🕊️",
    label: t(LABEL_KEY.done),
    img: ICON_SETS.birds.done,
  },
  dozing: {
    glyph: "💤",
    label: t(LABEL_KEY.dozing),
    img: ICON_SETS.birds.dozing,
  },
};

/**
 * The state word a bird's status line and the concierge's state lines say. Needing a reply (asking) says the needs-reply
 * word even when done or dozing (the word matches the badge); watching (the peer is working) says the watching word, even
 * if the peer is asking. The caller decides asking from what it reads (a bird's needsAnswer, the concierge's reply)
 */
export function stateLabel(state: BirdState, asking: boolean, watching = false): string {
  if (asking) return t(LABEL_KEY.waiting);
  if (watching) return t("birdWatchingLabel");
  return t(LABEL_KEY[state]);
}

/** Shared component that shows a BirdState as a WebP sprite instead of an emoji.
 * alt is empty — callers always put the state label text next to it, so it can be treated as decorative.
 * flip is the horizontal mirror for the garden (if everyone faces the same way it looks stuffed, so it is
 * split half and half based on the id).
 * set is the icon set assigned to the project (DEFAULT_ICON_SET = birds when unspecified).
 * asking means waiting on the user's reply (needsAnswer in lib/turn-verdict.ts). Overlays the "?" badge, shared by
 * all icon sets, at the top right. angry overlays the anger mark (isAngry in lib/turn-verdict.ts) at the top left; both can
 * show at once. The Garden and the Perch both render through this component */
export function BirdGlyph({
  state,
  size,
  flip = false,
  set = DEFAULT_ICON_SET,
  asking = false,
  angry = false,
}: {
  state: BirdState;
  size: number;
  flip?: boolean;
  set?: IconSetId;
  asking?: boolean;
  angry?: boolean;
}) {
  // Only working gets the "charging aura" effect class (.bird-working-fx in styles/perch-rows.css).
  // flip used to mirror directly with style.transform: scaleX(-1), but while working the CSS animation
  // (sway/peck) owns the same transform property, so it goes through a custom property (--glyph-flip)
  // instead. Both .bird-glyph-img in styles/perch-rows.css (at rest) and each working keyframes (during animation)
  // multiply by var(--glyph-flip, 1), so the mirror is kept whether working or not
  // The value is passed as a string. React doesn't append px to custom properties (--*) and passes the
  // value through stringified, so a number would also work, but this is a scaleX factor, not a length,
  // and the string form makes it explicit that the question of units doesn't apply to it
  const style = flip ? ({ "--glyph-flip": "-1" } as CSSProperties) : undefined;
  return (
    <span
      className={state === "dozing" ? "bird-glyph bird-glyph-dozing" : "bird-glyph"}
      style={{ "--glyph-size": `${size}px` } as CSSProperties}
    >
      {state === "working" && <WorkingAura src={ICON_SETS[set][state]} size={size} style={style} />}
      <img
        className={state === "working" ? "bird-glyph-img bird-working-fx" : "bird-glyph-img"}
        src={ICON_SETS[set][state]}
        width={size}
        height={size}
        alt=""
        draggable={false}
        style={style}
      />
      {asking && <BirdBadge kind="ask" />}
      {angry && <BirdBadge kind="anger" />}
    </span>
  );
}

/** The glow of the working aura: two copies of the sprite under it, one with a gold and one with a white drop-shadow,
 * each flickering by opacity on its own rhythm (.bird-aura in styles/perch-rows.css). A third, deep amber one under
 * them shows only in the Garden at rest, where the window is see-through and a light window behind would swallow
 * the light glow (.bird-aura-edge). Animating the filter itself made
 * WebKit repaint the sprite every frame while any bird was working; the copies are drawn once and only their opacity
 * changes, which the compositor does without repainting. They take the same shake/peck as the sprite (same class, same
 * start), so they move with it. Goes before the sprite inside a positioned frame (.bird-glyph, .chick-glyph) */
export function WorkingAura({ src, size, style }: { src: string; size: number; style?: CSSProperties }) {
  return (
    <>
      {(["edge", "gold", "white"] as const).map((tone) => (
        <img
          key={tone}
          className={`bird-aura bird-aura-${tone} bird-working-fx`}
          src={src}
          width={size}
          height={size}
          alt=""
          aria-hidden
          draggable={false}
          style={style}
        />
      ))}
    </>
  );
}

const ANGER_VEIN =
  "M8.5 2.5v2q0 4-4 4h-2M15.5 2.5v2q0 4 4 4h2M8.5 21.5v-2q0-4-4-4h-2M15.5 21.5v-2q0-4 4-4h2";

/** A mark drawn over the bird. "?" (needs reply) sits at the top right, the anger mark at the top left */
export function BirdBadge({ kind, inline = false }: { kind: "ask" | "anger"; inline?: boolean }) {
  const title = t(kind === "ask" ? "askingBadgeTitle" : "angerBadgeTitle");
  // inline: placed in the flow next to another mark (Recent activity rows) instead of over a bird
  return (
    <span
      className={`bird-badge bird-badge-${kind}${inline ? " bird-badge-inline" : ""}`}
      title={title}
      aria-label={title}
    >
      {kind === "ask" ? (
        "?"
      ) : (
        // The manga anger vein (💢) drawn as is, not an emoji font: four red corner brackets bending toward the
        // center. The same path is drawn twice, a thicker dark one underneath as the outline
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path className="bird-badge-anger-outline" d={ANGER_VEIN} />
          <path className="bird-badge-anger-vein" d={ANGER_VEIN} />
        </svg>
      )}
    </span>
  );
}
