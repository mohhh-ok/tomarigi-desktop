// The Concierge tab (docs/design/concierge.md "Concierge"; concierge-tab.ts): the concierge bird and its bubble alone, at the top
// center, drawn as in the Garden (GardenNode). It isn't placed or saved like the birds:
// dragging it moves the floating window, which is the concierge's size. It reports the size the window needs for it
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import type { ConciergeAdvice } from "@/lib/concierge";
import type { ConciergeLook } from "@/lib/concierge-look";
import { conciergeStatusLines, type ShownSuggestion } from "@/lib/concierge-status";
import { PLACE_EDGE_PX } from "@/lib/garden-place";
import type { SessionView } from "@/lib/sessions";
import { CONCIERGE_ID } from "./concierge";
import { birdBubble, bubbleText } from "./bubble";
import { ConciergeStatusReport } from "./concierge-status-report";
import { conciergeTabWindowSize, type ConciergeTabContent } from "./concierge-tab";
import { ConciergeSetupNote } from "./concierge-setup-note";
import { GardenNode } from "./garden";
import { onFadeHandlePointerDown } from "./garden-fade";

// The concierge's icon size here: a fixed size, since the window's size follows the concierge rather than the other way
// round (Claude's own decision: about the size it has beside a few birds in a 340×480 garden, so it reads the same)
const GLYPH_PX = 40;

export function ConciergeTabView({
  content,
  look,
  concierge,
  onOpenAiSettings,
  hasGranted,
  onFocus,
  canFocus,
  onSize,
  sessions,
  reports,
}: {
  // What the tab shows (conciergeTabContent): what the concierge needs without a provider, the Garden's empty message
  // with no session on screen, or the state lines and suggestions
  content: ConciergeTabContent;
  look: ConciergeLook;
  // suggestions: those that came with the advice (use-concierge.ts); only read for "report"
  concierge: { advice: ConciergeAdvice | null; suggestions: ShownSuggestion[] };
  // Opens the settings at the AI section (the "setup" bubble's button)
  onOpenAiSettings: () => void;
  hasGranted: boolean;
  onFocus?: (id: string) => void;
  canFocus?: (id: string) => boolean;
  // The window size it needs (CSS px; conciergeTabWindowSize)
  onSize: (size: { width: number; height: number }) => void;
  // The sessions on screen now: a line each in the bubble, built on every render so it is never out of date
  sessions: SessionView[];
  // The lines that reports have come, above the rest (docs/design/reports.md). A dev run only
  reports?: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const emptyRef = useRef<HTMLDivElement>(null);
  const [bubbleLayer, setBubbleLayer] = useState<HTMLDivElement | null>(null);
  const [gardenW, setGardenW] = useState(0);
  // A resize of the window, the header (its buttons wrap onto a row of their own) or the bubble isn't a render: measure
  // again for it
  const [, setResized] = useState(0);
  const observerRef = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    const again = () => setResized((n) => n + 1);
    const observer = new ResizeObserver(again);
    observerRef.current = observer;
    for (const el of document.querySelectorAll(".page-header, .tabs")) observer.observe(el);
    window.addEventListener("resize", again);
    return () => {
      observer.disconnect();
      observerRef.current = null;
      window.removeEventListener("resize", again);
    };
  }, []);

  // Measured after every render (the bubble's text, the window's size, the handle's label change it); onSize sends
  // only a changed size
  useLayoutEffect(() => {
    // The width follows the concierge and its bubble, and holds the handle's row with the header's buttons on one line
    // (the tab's label wraps on its own row below; styles/concierge.css). Never wider than that, so the window doesn't
    // grow wider for the label
    const brand = document.querySelector<HTMLElement>(".page-header .brand");
    const controls = document.querySelector<HTMLElement>(".page-header .header-controls");
    const header = brand?.parentElement;
    // The handle's -8px margin pulls it into the page's padding; 10px is the header's gap (base.css .page-header)
    const handleW =
      brand && controls && header
        ? brand.offsetWidth - 8 + 10 + controls.scrollWidth + (window.innerWidth - header.clientWidth)
        : 0;
    // At rest the tab row folds (styles/concierge.css); the window keeps the height it needs once shown, so what the
    // folded row gave up is counted back in
    const tabs = document.querySelector<HTMLElement>(".tabs");
    let folded = 0;
    if (tabs) {
      const cs = getComputedStyle(tabs);
      const now = tabs.getBoundingClientRect().height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
      // .tabs in styles/tabs.css: 6px above, 4px below, a 1px border under it
      folded = Math.max(0, tabs.scrollHeight + 1 + 10 - now);
    }
    const innerH = window.innerHeight + folded;
    const garden = containerRef.current;
    if (garden) {
      if (garden.clientWidth !== gardenW) setGardenW(garden.clientWidth);
      observerRef.current?.observe(garden);
      const box = garden.getBoundingClientRect();
      const node = garden.querySelector<HTMLElement>(".garden-node");
      const bubble = garden.querySelector<HTMLElement>(".speech-bubble-below");
      if (bubble) observerRef.current?.observe(bubble);
      const bottom = Math.max(
        node ? node.getBoundingClientRect().bottom : 0,
        bubble ? bubble.getBoundingClientRect().bottom : 0,
      );
      // Its border (1px each side) and PLACE_EDGE_PX inside it, as for the birds
      const edge = 2 * (PLACE_EDGE_PX + 1);
      onSize(
        conciergeTabWindowSize({
          innerW: window.innerWidth,
          innerH,
          gardenW: box.width,
          gardenH: box.height,
          contentW: Math.max(node?.offsetWidth ?? 0, bubble?.offsetWidth ?? 0) + edge,
          contentH: bottom > 0 ? bottom - box.top + PLACE_EDGE_PX + 1 : 0,
          handleW,
        }),
      );
      return;
    }
    const empty = emptyRef.current;
    if (!empty) return;
    // The empty message isn't stretched to the window's bottom: the room from its top to the window's bottom is what
    // it takes, and it needs its own height plus the page's bottom padding and border (base.css .page)
    const label = empty.querySelector<HTMLElement>(".garden-empty-label");
    const box = empty.getBoundingClientRect();
    onSize(
      conciergeTabWindowSize({
        innerW: window.innerWidth,
        innerH,
        gardenW: box.width,
        gardenH: window.innerHeight - box.top,
        contentW: (label?.offsetWidth ?? 0) + 16,
        contentH: box.height + 9,
        handleW,
      }),
    );
  });

  if (content === "empty") {
    return (
      <div className="empty garden-empty" ref={emptyRef}>
        <span className="fade-handle garden-empty-label" onPointerDown={onFadeHandlePointerDown}>
          {t(hasGranted ? "emptyNoSessions" : "emptyNeedsReauth")}
        </span>
      </div>
    );
  }

  const setup = content === "setup";
  const advice = setup ? null : concierge.advice;
  const session: SessionView = {
    id: CONCIERGE_ID,
    project: t("conciergeName"),
    slug: CONCIERGE_ID,
    state: "done",
    sinceMs: -1,
    summary: advice?.line,
  };
  const target = advice?.targetId;
  // The bubble holds every session's line and the suggestions; the advice's own line isn't shown, since the suggestions
  // take its place (a click on the concierge still jumps to the advice's session). A session's name jumps to its pane
  // as clicking its bird does; only those that can jump are links
  const canJump = (id: string) => Boolean(onFocus && canFocus?.(id));
  const { lines, more } = conciergeStatusLines(sessions, bubbleText);
  const report = setup ? (
    <ConciergeSetupNote onOpenAiSettings={onOpenAiSettings} />
  ) : (
    <ConciergeStatusReport
      lines={lines}
      more={more}
      suggestions={concierge.suggestions}
      sessions={sessions}
      canJump={canJump}
      onFocus={onFocus}
    />
  );
  return (
    <div
      className="garden garden-concierge-only"
      ref={containerRef}
      // The Garden's menu has only "Arrange", which has nothing to arrange here; the WebView's own menu doesn't show
      // either, as in the Garden (Claude's own decision)
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="garden-bubble-layer" ref={setBubbleLayer} />
      {gardenW > 0 && (
        <GardenNode
          session={session}
          position={{ x: gardenW / 2, y: PLACE_EDGE_PX }}
          gardenH={containerRef.current?.clientHeight ?? 0}
          containerRef={containerRef}
          entryOrigin="none"
          glyphSize={GLYPH_PX}
          iconSet="birds"
          onDragEnd={() => {}}
          stackOrder={1}
          bubbleLayer={bubbleLayer}
          focusable={Boolean(onFocus && target && canFocus?.(target))}
          onClick={() => target && onFocus?.(target)}
          concierge={look}
          dragMovesWindow
          showName={false}
          bubble={birdBubble(
            session,
            reports ? (
              <>
                {reports}
                {report}
              </>
            ) : (
              report
            ),
          )}
        />
      )}
    </div>
  );
}
