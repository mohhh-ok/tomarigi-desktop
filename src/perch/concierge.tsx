// The concierge's look (docs/design/concierge.md "Concierge"): the image the user picked (owl, penguin or their own), the
// same in every icon set so it reads as different from the session birds, and the one line of advice above the Perch /
// Recent activity lists. The choice in settings is concierge-image-settings.tsx. The Garden's concierge bird is a
// GardenNode (garden.tsx) drawn with ConciergeGlyph
import { useState, type CSSProperties } from "react";
import { t } from "@/lib/i18n";
import type { ConciergeAdvice } from "@/lib/concierge";
import { type ConciergeLook } from "@/lib/concierge-look";
import { glyphLayout, type ConciergeImageInfo } from "@/lib/concierge-image";
import { useConciergeImage } from "./use-concierge-image";
import owlImg from "@/assets/concierge/owl.webp";
import penguinImg from "@/assets/concierge/penguin.webp";
import { SpeechBubble } from "./bubble";
import { focusProps } from "./focus";

/** Id of the concierge's node in the Garden. Saved positions are keyed by it like a session's id */
export const CONCIERGE_ID = "concierge";

const CONCIERGE_IMG: Record<Exclude<ConciergeLook, "own">, string> = { owl: owlImg, penguin: penguinImg };

export type OwnImage = { src: string; info: Pick<ConciergeImageInfo, "width" | "height" | "crop"> };

/**
 * What is drawn for `look`: the own image while there is one and it draws (`brokenSrc` is the src that failed to),
 * else the owl in its place
 */
export function shownConcierge(look: ConciergeLook, image: OwnImage | null, brokenSrc: string | null): { own: OwnImage } | { src: string } {
  if (look === "own" && image && brokenSrc !== image.src) return { own: image };
  return { src: CONCIERGE_IMG[look === "own" ? "owl" : look] };
}

export function ConciergeGlyph({ look, size }: { look: ConciergeLook; size: number }) {
  return <LookGlyph look={look} image={useConciergeImage()} size={size} />;
}

/** The user's own image as the concierge (a preview in settings too); the owl when it can't be drawn */
export function OwnGlyph({ image, size }: { image: OwnImage; size: number }) {
  return <LookGlyph look="own" image={image} size={size} />;
}

/**
 * The own image is the whole image in a square box, scaled and moved so the crop fills it. An <img>, not a canvas, so
 * an animated image keeps moving; no background, so a transparent one shows what is behind
 */
function LookGlyph({ look, image, size }: { look: ConciergeLook; image: OwnImage | null; size: number }) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  const shown = shownConcierge(look, image, brokenSrc);
  if ("src" in shown) {
    return (
      <span className="bird-glyph concierge-glyph" style={{ "--glyph-size": `${size}px` } as CSSProperties}>
        <img className="bird-glyph-img" src={shown.src} width={size} height={size} alt="" draggable={false} />
      </span>
    );
  }
  const own = shown.own;
  const at = glyphLayout(own.info, size);
  return (
    <span
      className="bird-glyph concierge-glyph concierge-glyph-own"
      style={{ "--glyph-size": `${size}px`, width: size, height: size } as CSSProperties}
    >
      <img
        className="concierge-own-img"
        src={own.src}
        style={{ width: at.width, height: at.height, left: at.left, top: at.top }}
        alt=""
        draggable={false}
        onError={() => setBrokenSrc(own.src)}
      />
    </span>
  );
}

/**
 * Perch: the advice above the list, laid out like a Perch row (the concierge and its name on the first line, the
 * advice on the second) so the full line fits. Clicking it jumps like the Garden's concierge. Recent activity has no
 * concierge: it is a list of past events
 */
export function ConciergeLine({
  advice,
  look,
  onFocus,
  canFocus,
}: {
  advice: ConciergeAdvice | null;
  look: ConciergeLook;
  onFocus?: (id: string) => void;
  canFocus?: (id: string) => boolean;
}) {
  if (!advice) return null;
  const focus = advice.targetId ? focusProps(advice.targetId, onFocus, canFocus) : {};
  return (
    <div className={`concierge-line ${focus.className ?? ""}`} onClick={focus.onClick} title={t("conciergeTitle")}>
      <div className="bird-row-main">
        <ConciergeGlyph look={look} size={18} />
        <span className="name concierge-line-name">{t("conciergeName")}</span>
      </div>
      <SpeechBubble text={advice.line} placement="row" />
    </div>
  );
}
