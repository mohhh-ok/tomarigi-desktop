// Selecting text that starts on a link in the report (docs/design/reports.md "Plain URLs"). WebKit and Chromium make a
// press on an `<a href>` and a move a drag of the link, or nothing, never a selection of its text, also with
// `draggable="false"` or `-webkit-user-drag: none`. So a plain press on a link here is taken from the engine: kept still,
// its click opens the link as before; moved past the media drag's threshold, it selects from where it was pressed to
// the pointer, which the box by the selection then takes as any selection
import { useEffect, type RefObject } from "react";
import { startsDrag } from "@/lib/report-media-drag";

type Caret = { node: Node; offset: number };

const caretAt = (x: number, y: number): Caret | undefined => {
  const r = document.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : undefined;
};

export function useReportLinkSelection(articleRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let press: { x: number; y: number; anchor: Caret; moved: boolean } | null = null;

    const onDown = (e: MouseEvent) => {
      press = null;
      // A double click's word, a Shift+click's extension and the modifiers' own presses stay the engine's
      if (e.button !== 0 || e.detail > 1 || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      const target = e.target as Element;
      const article = articleRef.current;
      const link = target.closest?.("a");
      // A media inside a link is dragged by the media drag (R15)
      if (!article || !link || !article.contains(link) || target.closest("[data-media], img")) return;
      const anchor = caretAt(e.clientX, e.clientY);
      if (!anchor) return;
      e.preventDefault();
      window.getSelection()?.collapse(anchor.node, anchor.offset);
      press = { x: e.clientX, y: e.clientY, anchor, moved: false };
    };

    const onMove = (e: MouseEvent) => {
      if (!press) return;
      if (!(e.buttons & 1)) {
        press = null;
        return;
      }
      if (!press.moved && !startsDrag(e.clientX - press.x, e.clientY - press.y)) return;
      press.moved = true;
      const focus = caretAt(e.clientX, e.clientY);
      if (focus) window.getSelection()?.setBaseAndExtent(press.anchor.node, press.anchor.offset, focus.node, focus.offset);
    };

    const onUp = () => {
      press = null;
    };

    document.addEventListener("mousedown", onDown);
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
  }, [articleRef]);
}
