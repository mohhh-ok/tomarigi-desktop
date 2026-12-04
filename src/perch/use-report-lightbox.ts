// Which of the report's images and videos is shown enlarged (docs/design/reports.md "Enlarging a media (R18)")
import { useCallback, useState } from "react";
import { mediaNameOf } from "@/lib/report-media-drag";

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
  return { view, open, close, go };
}
