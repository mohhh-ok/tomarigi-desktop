// Dragging a media of the report onto a comment or the note (docs/design/reports.md "Dragging the report's media
// (R15)"). Inside the window the page's own drag, made with pointer events: Tauri's drop handler takes every native drag
// before the page. When it leaves the window, the app starts the OS's file drag with a copy of the media, so another app
// can take it ("Out of the window (issue #47)"); brought back, the app tells the page where, as for its own drag
import { useEffect, useLayoutEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listenHere } from "@/lib/window-events";
import { t } from "@/lib/i18n";
import type { AttachTarget } from "@/lib/report-attachments";
import {
  edgeScroll,
  HANDLE,
  isPart,
  leftWindow,
  mediaDropTarget,
  mediaFile,
  mediaNameOf,
  startsDrag,
  type DraggedMedia,
  type NewCommentPart,
} from "@/lib/report-media-drag";
import { isNarrow, seenArea } from "./report-narrow";

// The ghost's longest side, and how far it sits from the pointer
const GHOST_PX = 96;
const GHOST_OFFSET = 12;

interface Press {
  pointer: number;
  x: number;
  y: number;
  media: DraggedMedia;
  handle: Element;
  holder: HTMLElement;
  started: boolean;
}

/** The ghost that follows the pointer: a small picture of an image or of a video's frame, else the media's name */
function makeGhost(press: Press): HTMLElement {
  const ghost = document.createElement("div");
  ghost.className = "report-media-ghost";
  const { holder } = press;
  const img = holder.querySelector<HTMLImageElement>("img.report-image");
  const video = holder.querySelector("video");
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
  const name = mediaNameOf(holder) || press.media.alt || press.media.file;
  ghost.textContent = name;
  return ghost;
}

/** The scroller the pointer is over: narrow, the page; wide, the report or the side list. Its bottom edge is where it
 * is seen to end (seenArea): narrow, the band's top, so holding the media on the band scrolls the page */
function scrollerAt(x: number, last: HTMLElement | null): { el: HTMLElement; top: number; bottom: number } | null {
  const pick = (el: HTMLElement | null) => {
    if (!el) return null;
    const r = seenArea(el);
    return { el, top: Math.max(0, r.top), bottom: r.bottom };
  };
  if (isNarrow()) return pick(document.querySelector<HTMLElement>(".report-columns"));
  const side = document.querySelector<HTMLElement>(".report-side");
  const body = document.querySelector<HTMLElement>(".report-body");
  if (side && x >= side.getBoundingClientRect().left) return pick(side);
  if (body && x <= body.getBoundingClientRect().right) return pick(body);
  return pick(last);
}

export function useReportMediaDrag({
  id,
  mock,
  dragOut,
  withdrawn,
  endingRef,
  hover,
  hoverPart,
  attachMedia,
  newComment,
}: {
  id: string;
  mock: boolean;
  /** The platform lets a media be dragged out to another app (`reports_get`'s `dragOut`) */
  dragOut: boolean;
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

  // Withdrawn: nothing in the window is a target. Where the media can't go out, no drag starts and one running ends
  const withdrawnRef = useRef(withdrawn);
  withdrawnRef.current = withdrawn;
  const where = useRef({ id, mock, dragOut });
  where.current = { id, mock, dragOut };

  useEffect(() => {
    let press: Press | null = null;
    let ghost: HTMLElement | null = null;
    let frame = 0;
    let at = { x: 0, y: 0 };
    let target: AttachTarget | NewCommentPart | undefined;
    let lastScroller: HTMLElement | null = null;
    // The copy the app prepares when a drag starts, for when it leaves the window
    let prepared: Promise<string | null> | null = null;
    // The media last dragged out, for when it is brought back (the app names only its file and alt text)
    let wentOut: DraggedMedia | null = null;

    const canDrag = () => where.current.dragOut || !withdrawnRef.current;
    const targetAt = (x: number, y: number) =>
      withdrawnRef.current ? undefined : mediaDropTarget(document.elementFromPoint(x, y));
    const show = (t: typeof target) => {
      routes.current.hover(isPart(t) ? undefined : t);
      routes.current.hoverPart(isPart(t) ? t.part : null);
    };
    const findTarget = () => {
      target = targetAt(at.x, at.y);
      show(target);
    };
    const dropAt = (x: number, y: number, media: DraggedMedia) => {
      const t = endingRef.current ? undefined : targetAt(x, y);
      if (isPart(t)) routes.current.newComment(t.part, media, { x, y });
      else if (t) routes.current.attachMedia(t, media);
    };

    const prepare = (media: DraggedMedia) => {
      const { id, mock, dragOut } = where.current;
      if (!dragOut) return null;
      if (mock) return Promise.resolve("mock");
      return invoke<string | null>("reports_drag_out_prepare", { id, file: media.file, alt: media.alt }).catch(() => null);
    };
    const forget = () => {
      const p = prepared;
      prepared = null;
      if (!p) return;
      if (where.current.mock) return console.log("[mock] drag forget");
      void p.then((token) => token && invoke("reports_drag_out_forget", { token }));
    };
    const goOut = (media: DraggedMedia) => {
      const p = prepared;
      prepared = null;
      if (!p) return;
      wentOut = media;
      if (where.current.mock) return console.log(`[mock] drag out ${media.file}`);
      void p.then((token) => token && invoke("reports_drag_out_start", { token }));
    };

    // Scrolls the report or the side list when held near an edge and on no comment or note (over the note in the
    // narrow band, the page holds still). A part of the report's text doesn't hold it: the text fills the report, and
    // the comments out of view are reached through it
    const scrollAtEdge = () => {
      if (target && !isPart(target)) return false;
      const s = scrollerAt(at.x, lastScroller);
      if (!s) return false;
      lastScroller = s.el;
      const dy = edgeScroll(at.y, s.top, s.bottom);
      if (dy) s.el.scrollTop += dy;
      return dy !== 0;
    };

    /** Ends the page's drag; its prepared copy is let go unless the drag went out with it */
    const end = (out = false) => {
      cancelAnimationFrame(frame);
      ghost?.remove();
      ghost = null;
      if (press?.started) {
        document.body.classList.remove("report-media-dragging");
        show(undefined);
        try {
          (press.handle as HTMLElement).releasePointerCapture?.(press.pointer);
        } catch {
          /* already released */
        }
      }
      if (!out) forget();
      press = null;
      target = undefined;
    };

    const tick = () => {
      if (!press?.started) return;
      if (endingRef.current || !canDrag()) return end();
      if (scrollAtEdge()) findTarget();
      frame = requestAnimationFrame(tick);
    };

    const start = (p: Press) => {
      p.started = true;
      try {
        (p.handle as HTMLElement).setPointerCapture?.(p.pointer);
      } catch {
        /* the pointer is gone; the document still hears it while in the window */
      }
      document.body.classList.add("report-media-dragging");
      ghost = makeGhost(p);
      document.body.append(ghost);
      frame = requestAnimationFrame(tick);
      prepared = prepare(p.media);
    };

    const onPointerDown = (e: PointerEvent) => {
      // A drag whose release never came (let go where the window heard nothing) ends here, its ghost with it
      if (press) end();
      if (e.button !== 0 || !e.isPrimary || endingRef.current || !canDrag()) return;
      const pressed = mediaFile(e.target as Element);
      if (!pressed) return;
      press = { pointer: e.pointerId, x: e.clientX, y: e.clientY, ...pressed, started: false };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      at = { x: e.clientX, y: e.clientY };
      if (!press.started) {
        if (!startsDrag(e.clientX - press.x, e.clientY - press.y)) return;
        start(press);
      }
      if (where.current.dragOut && leftWindow(e.clientX, e.clientY, window.innerWidth, window.innerHeight)) {
        const media = press.media;
        end(true);
        goOut(media);
        return;
      }
      if (ghost) ghost.style.transform = `translate(${e.clientX + GHOST_OFFSET}px, ${e.clientY + GHOST_OFFSET}px)`;
      findTarget();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      const p = press;
      if (p.started) {
        // The click that follows a drag would open a link around an image or play a player
        const swallow = (c: MouseEvent) => {
          c.preventDefault();
          c.stopPropagation();
        };
        document.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => document.removeEventListener("click", swallow, true), 0);
        end();
        dropAt(e.clientX, e.clientY, p.media);
      } else press = null;
    };

    // The media dragged out and brought back over this window: the app tells where (report_attach.rs on_drag), and it
    // goes where the page's drag would have taken it. Sent to this window only, so another report's window never gets it
    const offNative = where.current.mock
      ? null
      : listenHere<{ x?: number; y?: number; media?: { file: string; alt: string }; mediaDrop?: boolean; leave?: boolean }>("report-drag", (e) => {
          const { x, y, mediaDrop, leave } = e.payload;
          if (!e.payload.media && !leave) return;
          if (leave || !e.payload.media || x === undefined || y === undefined) return show(undefined);
          const media: DraggedMedia =
            wentOut?.file === e.payload.media.file ? wentOut : { ...e.payload.media, kind: "image" };
          at = { x, y };
          if (mediaDrop) {
            show(undefined);
            dropAt(x, y, media);
            return;
          }
          findTarget();
          if (scrollAtEdge()) findTarget();
        });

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
      if ((e.target as Element).closest?.(".report-markdown [data-media], [data-media] [data-media-drag]")) e.preventDefault();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && canDrag() && (e.target as Element).closest?.(HANDLE)) e.preventDefault();
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("dragstart", onDragStart, true);
    document.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("blur", onCancel);
    return () => {
      end();
      void offNative?.then((f) => f());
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

/**
 * Withdrawn where media go out to other apps (`outOnly`), they only go out: the tabs say so (the report isn't rendered
 * again for it, which would undo its marks); a tab put back for a media that failed takes the label of the one it
 * replaces
 */
export function useWithdrawnTabLabels(articleRef: React.RefObject<HTMLElement | null>, html: string, outOnly: boolean) {
  useLayoutEffect(() => {
    const article = articleRef.current;
    if (!article || !outOnly) return;
    const label = t("reportMediaDragLabelOut");
    for (const tab of article.querySelectorAll(".report-media-handle")) {
      tab.setAttribute("aria-label", label);
      tab.setAttribute("title", label);
    }
  }, [articleRef, html, outOnly]);
}
