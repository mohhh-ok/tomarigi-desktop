// Which of the report's images and videos is shown enlarged (docs/design/reports.md "Enlarging a media (R18)"), and
// what in the report opens it: the enlarge button and a click on an image
import { useCallback, useEffect, useRef, useState } from "react";
import { mediaNameOf, startsDrag } from "@/lib/report-media-drag";

// Smaller than this on a side, an image on a line of its own has its enlarge button beside its tab, not over its corner
const TINY_PX = 48;

export interface LightboxItem {
  url: string;
  kind: "image" | "video";
  alt: string;
  /** The copy's name, when the app gave one: the view can then be dragged out (#47) */
  file?: string;
  name: string;
  /** What its tab in the report says it does: the view's tab says the same (onto a comment, or to other apps too) */
  dragLabel?: string;
  /** Where it stands in the article: its video is paused while enlarged and goes on from the view's time after */
  wrapper: HTMLElement;
}

/** Every image and video the article shows in place, in report order. Read at each open, so one turned into its alt
 * text since is left out */
export function lightboxItems(article: HTMLElement): LightboxItem[] {
  const items: LightboxItem[] = [];
  for (const wrapper of article.querySelectorAll<HTMLElement>("[data-zoom]")) {
    const media = wrapper.querySelector<HTMLImageElement | HTMLVideoElement>(":scope > img.report-image, :scope > video.report-video");
    if (!media) continue;
    const kind = media instanceof HTMLVideoElement ? "video" : "image";
    const alt = media instanceof HTMLImageElement ? media.alt : (media.getAttribute("aria-label") ?? "");
    const dragLabel = wrapper.querySelector(":scope > .report-media-handle")?.getAttribute("aria-label") ?? undefined;
    items.push({ url: media.currentSrc || media.src, kind, alt, file: wrapper.dataset.media, name: mediaNameOf(wrapper) || alt || kind, dragLabel, wrapper });
  }
  return items;
}

export interface Lightbox {
  items: LightboxItem[];
  index: number;
}

export function useReportLightbox(articleRef: React.RefObject<HTMLElement | null>) {
  const [view, setView] = useState<Lightbox | null>(null);
  const open = useCallback(
    (wrapper: Element | null) => {
      const article = articleRef.current;
      if (!article || !wrapper) return;
      const items = lightboxItems(article);
      const index = items.findIndex((i) => i.wrapper === wrapper);
      if (index >= 0) setView({ items, index });
    },
    [articleRef],
  );
  const close = useCallback(() => setView(null), []);
  const go = useCallback((index: number) => setView((v) => (v ? { ...v, index } : v)), []);

  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => (pressedAt.current = { x: e.clientX, y: e.clientY });
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);

  /** A click in the article that opens the view; true when it was one of its (the article's handler stops there) */
  const takeClick = (e: React.MouseEvent): boolean => {
    const target = e.target as Element;
    // The enlarge button is taken before the link around an image (R18)
    const enlarge = target.closest(".report-media-enlarge");
    if (enlarge) {
      e.preventDefault();
      open(enlarge.closest("[data-zoom]"));
      return true;
    }
    // A click on an image that isn't in a link enlarges it (R18); one in a link opens the link. A press that moved was a
    // drag: WebKit sends the click of a drag cancelled by Esc to the image, which had the pointer captured
    const image = target.closest("[data-zoom] > img.report-image");
    if (image && !target.closest("a")) {
      const down = pressedAt.current;
      if (down && !startsDrag(e.clientX - down.x, e.clientY - down.y)) open(image.parentElement);
      return true;
    }
    return false;
  };
  return { view, open, close, go, takeClick };
}

/** An image on a line of its own too small to carry the enlarge button over its corner gets it beside its tab (R18) */
export function useTinyEnlargeButtons(articleRef: React.RefObject<HTMLElement | null>, html: string) {
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return;
    const placeButton = (img: Element) => {
      const wrapper = img.parentElement;
      if (!(img instanceof HTMLImageElement) || !wrapper?.matches(".report-media-block[data-zoom]")) return;
      wrapper.classList.toggle("report-media-tiny", img.offsetWidth < TINY_PX || img.offsetHeight < TINY_PX);
    };
    const onLoad = (e: Event) => placeButton(e.target as Element);
    for (const img of article.querySelectorAll<HTMLImageElement>("[data-zoom] > img")) if (img.complete && img.naturalWidth) placeButton(img);
    // `load` doesn't bubble, so it is caught on its way down
    article.addEventListener("load", onLoad, true);
    return () => article.removeEventListener("load", onLoad, true);
  }, [articleRef, html]);
}
