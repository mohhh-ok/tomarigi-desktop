// Dragging a media of the report onto a comment or the note (docs/design/reports.md "Dragging the report's media
// (R15)"). The page's own drag, made with pointer events: Tauri's drop handler takes every native drag before the page,
// and a native drag could leave the window and hand the file to another app. So no native drag starts from a media
import { useEffect, useRef } from "react";
import type { AttachTarget } from "@/lib/report-attachments";
import {
  edgeScroll,
  HANDLE,
  isPart,
  mediaDropTarget,
  mediaFile,
  startsDrag,
  type DraggedMedia,
  type NewCommentPart,
} from "@/lib/report-media-drag";
import { GRIP } from "@/lib/report-markdown";

const isNarrow = () => window.matchMedia("(max-width: 719px)").matches;
// The ghost's longest side, and how far it sits from the pointer
const GHOST_PX = 96;
const GHOST_OFFSET = 12;

interface Press {
  pointer: number;
  x: number;
  y: number;
  media: DraggedMedia;
  handle: Element;
  started: boolean;
}

/** The ghost that follows the pointer: a small picture of an image or of a video's frame, else the media's name */
function makeGhost(press: Press): HTMLElement {
  const ghost = document.createElement("div");
  ghost.className = "report-media-ghost";
  const holder = press.handle.closest<HTMLElement>("[data-media]");
  const img = holder instanceof HTMLImageElement ? holder : null;
  const video = holder?.querySelector("video");
  const fit = (w: number, h: number) => {
    const s = Math.min(1, GHOST_PX / Math.max(w, h, 1));
    return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
  };
  if (img) {
    const pic = img.cloneNode() as HTMLImageElement;
    pic.removeAttribute("class");
    for (const a of [...pic.attributes]) if (a.name.startsWith("data-")) pic.removeAttribute(a.name);
    const [w, h] = fit(img.naturalWidth || img.width, img.naturalHeight || img.height);
    pic.width = w;
    pic.height = h;
    ghost.append(pic);
    return ghost;
  }
  if (video && video.videoWidth > 0) {
    const [w, h] = fit(video.videoWidth, video.videoHeight);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    try {
      canvas.getContext("2d")?.drawImage(video, 0, 0, w, h);
      ghost.append(canvas);
      return ghost;
    } catch {
      /* a frame that can't be drawn: the name stands for it */
    }
  }
  ghost.classList.add("report-media-ghost-name");
  const name = holder?.querySelector(".report-media-handle-name")?.textContent || press.media.alt || press.media.file;
  ghost.textContent = name;
  return ghost;
}

/** The scroller the pointer is over: narrow, the page; wide, the report or the side list. Its bottom edge, narrow,
 * is the band's top, so holding the media on the band scrolls the page */
function scrollerAt(x: number, last: HTMLElement | null): { el: HTMLElement; top: number; bottom: number } | null {
  const pick = (el: HTMLElement | null) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const band = isNarrow() ? parseFloat(getComputedStyle(el).getPropertyValue("--report-compose-h")) || 0 : 0;
    return { el, top: Math.max(0, r.top), bottom: Math.min(window.innerHeight, r.bottom) - band };
  };
  if (isNarrow()) return pick(document.querySelector<HTMLElement>(".report-columns"));
  const side = document.querySelector<HTMLElement>(".report-side");
  const body = document.querySelector<HTMLElement>(".report-body");
  if (side && x >= side.getBoundingClientRect().left) return pick(side);
  if (body && x <= body.getBoundingClientRect().right) return pick(body);
  return pick(last);
}

export function useReportMediaDrag({
  withdrawn,
  endingRef,
  hover,
  hoverPart,
  attachMedia,
  newComment,
}: {
  withdrawn: boolean;
  endingRef: React.MutableRefObject<boolean>;
  hover: (target: AttachTarget | undefined) => void;
  /** The part of the report a drop would make a new comment on, or none */
  hoverPart: (part: Element | null) => void;
  attachMedia: (target: AttachTarget, media: { file: string; alt: string }) => void;
  /** Dropped on a part with no comment: a new comment there, with the media attached */
  newComment: (part: Element, media: DraggedMedia, at: { x: number; y: number }) => void;
}) {
  const routes = useRef({ hover, hoverPart, attachMedia, newComment });
  routes.current = { hover, hoverPart, attachMedia, newComment };

  // Withdrawn, no drag starts; one running ends. Native drags stay stopped either way
  const withdrawnRef = useRef(withdrawn);
  withdrawnRef.current = withdrawn;

  useEffect(() => {
    let press: Press | null = null;
    let ghost: HTMLElement | null = null;
    let frame = 0;
    let at = { x: 0, y: 0 };
    let target: AttachTarget | NewCommentPart | undefined;
    let lastScroller: HTMLElement | null = null;

    // An image shows, while the pointer is on it, the players' grip in its corner (R15). One mark for the window, laid
    // over the image and letting the pointer through, so nothing in the report changes under the pointer
    const mark = document.createElement("span");
    mark.className = "report-media-hover-grip";
    mark.innerHTML = GRIP;
    mark.hidden = true;
    document.body.append(mark);
    let marked: Element | null = null;
    const unmark = () => {
      marked = null;
      mark.hidden = true;
    };
    const markImage = (img: Element) => {
      const r = img.getBoundingClientRect();
      marked = img;
      mark.style.transform = `translate(${r.left + 6}px, ${r.top + 6}px)`;
      mark.hidden = false;
    };
    const onPointerOver = (e: PointerEvent) => {
      if (withdrawnRef.current) return unmark();
      const img = (e.target as Element).closest?.(`.report-markdown img${HANDLE}`);
      if (img && img !== marked && !press?.started) markImage(img);
    };
    const onPointerOut = (e: PointerEvent) => {
      if (marked && e.target === marked && !marked.contains(e.relatedTarget as Node | null)) unmark();
    };

    const targetAt = (x: number, y: number) => mediaDropTarget(document.elementFromPoint(x, y));
    const findTarget = () => {
      target = targetAt(at.x, at.y);
      routes.current.hover(isPart(target) ? undefined : target);
      routes.current.hoverPart(isPart(target) ? target.part : null);
    };

    const end = () => {
      cancelAnimationFrame(frame);
      ghost?.remove();
      ghost = null;
      if (press?.started) {
        document.body.classList.remove("report-media-dragging");
        routes.current.hover(undefined);
        routes.current.hoverPart(null);
        try {
          (press.handle as HTMLElement).releasePointerCapture?.(press.pointer);
        } catch {
          /* already released */
        }
      }
      press = null;
      target = undefined;
    };

    // Each frame while dragging: the page scrolls when the pointer is near an edge and on no comment or note (over the
    // note in the narrow band, the page holds still). A part of the report's text doesn't hold it: the text fills the
    // report, and the comments out of view are reached through it
    const tick = () => {
      if (!press?.started) return;
      if (withdrawnRef.current || endingRef.current) return end();
      if (!target || isPart(target)) {
        const s = scrollerAt(at.x, lastScroller);
        if (s) {
          lastScroller = s.el;
          const dy = edgeScroll(at.y, s.top, s.bottom);
          if (dy) {
            s.el.scrollTop += dy;
            findTarget();
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };

    const start = (p: Press) => {
      p.started = true;
      unmark();
      try {
        (p.handle as HTMLElement).setPointerCapture?.(p.pointer);
      } catch {
        /* the pointer is gone; the document still hears it while in the window */
      }
      document.body.classList.add("report-media-dragging");
      ghost = makeGhost(p);
      document.body.append(ghost);
      frame = requestAnimationFrame(tick);
    };

    const onPointerDown = (e: PointerEvent) => {
      // A drag whose release never came (let go where the window heard nothing) ends here, its ghost with it
      if (press) end();
      if (e.button !== 0 || !e.isPrimary || endingRef.current || withdrawnRef.current) return;
      const handle = (e.target as Element).closest?.(HANDLE);
      const media = handle && mediaFile(handle);
      if (!handle || !media) return;
      press = { pointer: e.pointerId, x: e.clientX, y: e.clientY, media, handle, started: false };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      at = { x: e.clientX, y: e.clientY };
      if (!press.started) {
        if (!startsDrag(e.clientX - press.x, e.clientY - press.y)) return;
        start(press);
      }
      if (ghost) ghost.style.transform = `translate(${e.clientX + GHOST_OFFSET}px, ${e.clientY + GHOST_OFFSET}px)`;
      findTarget();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      const p = press;
      if (p.started) {
        const t = endingRef.current || withdrawnRef.current ? undefined : targetAt(e.clientX, e.clientY);
        // The click that follows a drag would open a link around an image or play a player
        const swallow = (c: MouseEvent) => {
          c.preventDefault();
          c.stopPropagation();
        };
        document.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => document.removeEventListener("click", swallow, true), 0);
        end();
        if (isPart(t)) routes.current.newComment(t.part, p.media, { x: e.clientX, y: e.clientY });
        else if (t) routes.current.attachMedia(t, p.media);
      } else press = null;
    };

    const onCancel = () => press && end();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !press?.started) return;
      // Esc ends the drag only, not the box by a selection under it
      e.preventDefault();
      e.stopImmediatePropagation();
      end();
    };
    // No native drag from a media (an <img>, a <video> in Chromium), and no selection started on a handle
    const onDragStart = (e: DragEvent) => {
      if ((e.target as Element).closest?.(".report-markdown [data-media]")) e.preventDefault();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && !withdrawnRef.current && (e.target as Element).closest?.(HANDLE)) e.preventDefault();
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("dragstart", onDragStart, true);
    document.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("blur", onCancel);
    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    // The mark stays where the image was; a scroll moves the image away from it
    document.addEventListener("scroll", unmark, true);
    return () => {
      end();
      mark.remove();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("scroll", unmark, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("dragstart", onDragStart, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("blur", onCancel);
    };
  }, [endingRef]);
}
