// An image or a video of the report shown enlarged over the window, like a lightbox (docs/design/reports.md "Enlarging
// a media (R18)"). Drawn into the body, outside the article: the view only reads the article, so the draft, the box by a
// selection and the marks stay as they were under it
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MdChevronLeft, MdChevronRight, MdClose, MdDragIndicator, MdFitScreen, MdZoomIn } from "react-icons/md";
import { t } from "@/lib/i18n";
import { canZoom, fitSize, stepIndex, zoomScroll, type Size } from "@/lib/report-lightbox";
import { startsDrag } from "@/lib/report-media-drag";
import type { Lightbox, LightboxItem } from "./use-report-lightbox";

interface PlayerState {
  time: number;
  playing: boolean;
  volume: number;
  muted: boolean;
  rate: number;
}

const playerState = (v: HTMLVideoElement): PlayerState => ({
  time: v.currentTime,
  playing: !v.paused && !v.ended,
  volume: v.volume,
  muted: v.muted,
  rate: v.playbackRate,
});

function setPlayer(v: HTMLVideoElement, s: PlayerState, play: boolean) {
  v.volume = s.volume;
  v.muted = s.muted;
  v.playbackRate = s.rate;
  if (Number.isFinite(s.time)) v.currentTime = s.time;
  if (play && s.playing) void v.play().catch(() => {});
}

const reportPlayer = (item: LightboxItem) =>
  item.kind === "video" && item.wrapper.isConnected ? item.wrapper.querySelector<HTMLVideoElement>(":scope > video") : null;

const FOCUSABLE = "button:not([disabled]), video[controls], [tabindex]:not([tabindex='-1'])";

export function ReportLightbox({
  view,
  onGo,
  onClose,
  closeRef,
  inert = false,
}: {
  view: Lightbox;
  onGo: (index: number) => void;
  onClose: () => void;
  /** Set to the view's own close, which hands a video's state back: the window's one Esc listener closes it with that (R20) */
  closeRef?: React.RefObject<(() => void) | null>;
  /** Under the close dialog (R20): its keys and presses do nothing meanwhile */
  inert?: boolean;
}) {
  const { items, index } = view;
  const item = items[index];
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [area, setArea] = useState<Size>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<Size>({ w: 0, h: 0 });
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);
  // Where to scroll once shown at its own size: the point clicked, in the fitted image's coordinates
  const zoomAt = useRef<{ x: number; y: number } | null>(null);
  // The report's player as it was before opening, given back if the view's can't play it
  const before = useRef<PlayerState | null>(null);
  const failedRef = useRef(false);
  failedRef.current = failed;

  useLayoutEffect(() => {
    setNatural({ w: 0, h: 0 });
    setZoomed(false);
    setFailed(false);
  }, [index]);

  // The focus goes to the view itself, not its close button (a ring on ✕ drew the eye to closing it, in the UI check),
  // and comes back to where it was (the box's field with its caret) when closed. Tab goes on to the buttons
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    rootRef.current?.focus({ preventScroll: true });
    return () => was?.focus?.({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    // The room around the media is the stage's padding (wider at the sides when the ‹ › buttons are there)
    const measure = () => {
      const s = getComputedStyle(stage);
      const px = (v: string) => Number.parseFloat(v) || 0;
      setArea({
        w: Math.max(0, stage.clientWidth - px(s.paddingLeft) - px(s.paddingRight)),
        h: Math.max(0, stage.clientHeight - px(s.paddingTop) - px(s.paddingBottom)),
      });
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(stage);
    return () => seen.disconnect();
  }, []);

  // A video goes on from where it was in the report, which is paused meanwhile: one plays, in one place. Its state is
  // read once on entering it: an effect run again (React's strict mode) would read it already paused
  const entered = useRef<LightboxItem | null>(null);
  useEffect(() => {
    const v = videoRef.current;
    const original = reportPlayer(item);
    if (entered.current !== item) {
      entered.current = item;
      before.current = original ? playerState(original) : null;
      original?.pause();
    }
    if (!v || !before.current) return;
    const s = before.current;
    const onMeta = () => setPlayer(v, s, true);
    if (v.readyState >= 1) onMeta();
    else v.addEventListener("loadedmetadata", onMeta, { once: true });
    return () => v.removeEventListener("loadedmetadata", onMeta);
  }, [item]);

  // The view's player's time goes back to the report's; it plays on there only when the view is closed
  const handOff = (closing: boolean) => {
    const original = reportPlayer(item);
    const v = videoRef.current;
    if (!original) return;
    if (failedRef.current || !v) {
      if (before.current) setPlayer(original, before.current, true);
      return;
    }
    setPlayer(original, playerState(v), closing);
    v.pause();
  };
  const close = () => {
    handOff(true);
    onClose();
  };
  const goTo = (to: number) => {
    if (to === index) return;
    handOff(false);
    onGo(to);
  };
  const actions = useRef({ close, goTo });
  actions.current = { close, goTo };

  // Esc is the window's one key listener's (use-report-keys.ts), which closes the view by `closeRef` in R20's order. The
  // arrows and Tab are the view's while it is open, and do nothing while the close dialog is over it
  useEffect(() => {
    if (!closeRef) return;
    closeRef.current = () => actions.current.close();
    return () => void (closeRef.current = null);
  }, [closeRef]);
  useEffect(() => {
    if (inert) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "ArrowLeft") actions.current.goTo(stepIndex(index, -1, items.length));
      else if (e.key === "ArrowRight") actions.current.goTo(stepIndex(index, 1, items.length));
      else if (e.key === "Tab") {
        const all = [...(rootRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
        if (!all.length) return;
        const at = all.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : at === all.length - 1 ? 0 : at + 1;
        all[next].focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [index, items.length, inert]);

  const shownNatural = item.kind === "video" && natural.w === 0 ? { w: area.w, h: Math.round((area.w * 9) / 16) } : natural;
  const fitted = fitSize(shownNatural, area);
  const zoomable = item.kind === "image" && !failed && canZoom(natural, fitted);
  const big = zoomed && zoomable;

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!big || !stage) return;
    // The button shows it from its top-left, where a screenshot is read from; a click, from the point clicked
    const at = zoomAt.current ?? { x: 0, y: 0 };
    zoomAt.current = null;
    // The area seen is the stage less its padding at the sides (room for the ‹ › buttons)
    const s = getComputedStyle(stage);
    const seen = {
      w: stage.clientWidth - (Number.parseFloat(s.paddingLeft) || 0) - (Number.parseFloat(s.paddingRight) || 0),
      h: stage.clientHeight - (Number.parseFloat(s.paddingTop) || 0) - (Number.parseFloat(s.paddingBottom) || 0),
    };
    const to = zoomScroll(at, fitted, natural, seen);
    stage.scrollLeft = to.left;
    stage.scrollTop = to.top;
    // Only on zooming in: the scroll is the user's afterwards
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [big]);

  // Moving the image around at its own size: the page's own pan, so a press on it doesn't drag it out (its tab does)
  const pan = useRef<{ pointer: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const onPanDown = (e: React.PointerEvent) => {
    const stage = stageRef.current;
    if (!big || !stage || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pan.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, left: stage.scrollLeft, top: stage.scrollTop, moved: false };
  };
  const onPanMove = (e: React.PointerEvent) => {
    const p = pan.current;
    const stage = stageRef.current;
    if (!p || !stage || e.pointerId !== p.pointer) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved && !startsDrag(dx, dy)) return;
    p.moved = true;
    stage.scrollLeft = p.left - dx;
    stage.scrollTop = p.top - dy;
  };
  const panned = useRef(false);
  const onPanUp = (e: React.PointerEvent) => {
    const p = pan.current;
    if (!p || e.pointerId !== p.pointer) return;
    panned.current = p.moved;
    pan.current = null;
  };
  const onImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (big) {
      if (!panned.current) setZoomed(false);
      panned.current = false;
      return;
    }
    if (!zoomable) return;
    const r = e.currentTarget.getBoundingClientRect();
    zoomAt.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    setZoomed(true);
  };

  // A click on the backdrop closes the view: a press and a release both on it, so a pan or a drag let go there doesn't
  const isBackdrop = (el: EventTarget | null) =>
    el === rootRef.current || el === stageRef.current || (el instanceof Element && el.classList.contains("report-lightbox-inner"));
  const downOnBackdrop = useRef(false);

  const many = items.length > 1;
  const label = item.alt || item.name;
  const drag = item.file ? { "data-media": item.file, "data-media-kind": item.kind, "data-alt": item.alt } : {};
  const size = big ? natural : fitted;

  return createPortal(
    <div
      ref={rootRef}
      className={`report-lightbox${big ? " report-lightbox-zoomed" : ""}${many ? " report-lightbox-many" : ""}`}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-label={label}
      inert={inert}
      {...drag}
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={(e) => (downOnBackdrop.current = isBackdrop(e.target))}
      onPointerUp={(e) => {
        if (downOnBackdrop.current && isBackdrop(e.target)) close();
        downOnBackdrop.current = false;
      }}
    >
      <div className="report-lightbox-bar">
        {item.file ? (
          <span
            className="report-media-handle report-lightbox-tab"
            data-media-drag
            role="img"
            aria-label={item.dragLabel ?? t("reportMediaDragLabel")}
            title={item.dragLabel ?? t("reportMediaDragLabel")}
          >
            <MdDragIndicator className="report-media-grip-icon" aria-hidden />
            <span className="report-media-handle-name" data-name={item.name} />
          </span>
        ) : (
          <span className="report-lightbox-name">{item.name}</span>
        )}
        <span className="report-lightbox-position">{many ? t("reportLightboxPosition", [String(index + 1), String(items.length)]) : ""}</span>
        <span className="report-lightbox-actions">
          {zoomable && (
            <button
              type="button"
              className="report-lightbox-button"
              onClick={() => setZoomed((z) => !z)}
              aria-label={t(big ? "reportLightboxFit" : "reportLightboxActualSize")}
              title={t(big ? "reportLightboxFit" : "reportLightboxActualSize")}
            >
              {big ? <MdFitScreen aria-hidden /> : <MdZoomIn aria-hidden />}
              <span>{t(big ? "reportLightboxFit" : "reportLightboxActualSize")}</span>
            </button>
          )}
          <button type="button" className="report-lightbox-button" onClick={close} aria-label={t("reportLightboxClose")} title={t("reportLightboxClose")}>
            <MdClose aria-hidden />
          </button>
        </span>
      </div>
      <div className="report-lightbox-stage" ref={stageRef}>
        <div className="report-lightbox-inner">
          {failed ? (
            <span className="report-lightbox-failed">
              <span className="report-image-alt">{t("reportImage", label)}</span> <span className="report-image-note">({t("reportLightboxFailed")})</span>
            </span>
          ) : item.kind === "image" ? (
            <img
              key={item.url}
              className={`report-image report-lightbox-media${zoomable ? (big ? " report-lightbox-pan" : " report-lightbox-zoomable") : ""}`}
              src={item.url}
              alt={item.alt}
              draggable={false}
              style={size.w ? { width: size.w, height: size.h } : { visibility: "hidden" }}
              onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              onError={() => setFailed(true)}
              onClick={onImageClick}
              onPointerDown={onPanDown}
              onPointerMove={onPanMove}
              onPointerUp={onPanUp}
              onPointerCancel={onPanUp}
            />
          ) : (
            <video
              key={item.url}
              ref={videoRef}
              className="report-lightbox-media"
              src={item.url}
              controls
              playsInline
              preload="auto"
              draggable={false}
              aria-label={item.alt}
              style={{ width: fitted.w, height: fitted.h }}
              onLoadedMetadata={(e) => setNatural({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
              onError={() => setFailed(true)}
            />
          )}
        </div>
      </div>
      {many && index > 0 && (
        <button type="button" className="report-lightbox-nav report-lightbox-prev" onClick={() => goTo(index - 1)} aria-label={t("reportLightboxPrev")} title={t("reportLightboxPrev")}>
          <MdChevronLeft aria-hidden />
        </button>
      )}
      {many && index < items.length - 1 && (
        <button type="button" className="report-lightbox-nav report-lightbox-next" onClick={() => goTo(index + 1)} aria-label={t("reportLightboxNext")} title={t("reportLightboxNext")}>
          <MdChevronRight aria-hidden />
        </button>
      )}
    </div>,
    document.body,
  );
}
