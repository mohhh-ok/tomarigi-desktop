// Settings: the concierge's look (docs/design/concierge.md "Concierge"): the owl, the penguin, or the user's own image
// (issue #42), with the part of it shown chosen before it is used. The image comes from the system's file dialog or a
// drop on this section; in the app both go through Rust (lib/concierge-image.ts), in the browser mock through an <input>
// and an HTML drop
import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { t } from "@/lib/i18n";
import { MESSAGE_MARK, splitAround } from "@/lib/message-mark";
import type { ConciergeLook } from "@/lib/concierge-look";
import {
  MIN_CROP,
  MIN_SIDE_PX,
  REFUSAL_TEXT,
  commitConciergeImage,
  discardConciergeImage,
  dropConciergeImage,
  initialCrop,
  moveCrop,
  pickConciergeImage,
  refusalAfter,
  resizeCrop,
  stageMockFile,
  type Crop,
  type Refusal,
  type RefusalEvent,
  type Staged,
} from "@/lib/concierge-image";
import { ConciergeGlyph, OwnGlyph } from "./concierge";
import { Phrase } from "./phrase";
import { setConciergeImage, useConciergeImage } from "./use-concierge-image";

const LOOK_LABEL: Record<Exclude<ConciergeLook, "own">, () => string> = {
  owl: () => t("conciergeLookOwl"),
  penguin: () => t("conciergeLookPenguin"),
};

/** The Garden's largest concierge (GLYPH_MAX_PX in lib/garden-fit.ts), the settings card's and the Perch line's */
const PREVIEW_SIZES = { garden: 52, card: 40, row: 18 } as const;
const EDITOR_BOX = 240;

interface Editor {
  src: string;
  width: number;
  height: number;
  crop: Crop;
  /** A new image (staged), not the one in use being re-cropped */
  fresh: boolean;
}

/** The image's own size, or null when this engine can't draw it */
async function naturalSize(src: string): Promise<{ width: number; height: number } | null> {
  const img = new Image();
  img.src = src;
  try {
    await img.decode();
  } catch {
    return null;
  }
  return img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null;
}

export function ConciergeSettings({ look, onChange }: { look: ConciergeLook; onChange: (look: ConciergeLook) => void }) {
  const image = useConciergeImage();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // The reason changes only through refusalAfter (docs/design/concierge.md, when the reason goes)
  const note = useCallback((event: RefusalEvent) => setRefused((current) => refusalAfter(current, event)), []);

  const take = useCallback(
    async (staging: Promise<Staged>, how: "pick" | "drop") => {
      note({ kind: how });
      setBusy(true);
      try {
        const staged = await staging;
        if (staged.result === "cancelled") return;
        if (staged.result === "refused") return note({ kind: "refused", reason: staged.reason });
        const size = await naturalSize(staged.src);
        const reason: Refusal | null = !size ? "undecodable" : Math.min(size.width, size.height) < MIN_SIDE_PX ? "too-small" : null;
        if (reason || !size) {
          await discardConciergeImage();
          return note({ kind: "refused", reason: reason ?? "undecodable" });
        }
        setEditor({ src: staged.src, ...size, crop: initialCrop(), fresh: true });
      } catch {
        note({ kind: "refused", reason: "unreadable" });
      } finally {
        setBusy(false);
      }
    },
    [note],
  );

  const choose = (option: ConciergeLook) => {
    note({ kind: "look" });
    onChange(option);
  };

  const pick = () => {
    if (busy) return;
    if (isTauri()) return void take(pickConciergeImage(), "pick");
    note({ kind: "pick" });
    fileRef.current?.click();
  };

  // A file dragged from outside onto the window (concierge_image.rs via report_attach.rs on_file_drag): taken only over
  // this section
  useEffect(() => {
    if (!isTauri()) return;
    const off = import("@/lib/window-events").then(({ listenHere }) =>
      listenHere<{ x?: number; y?: number; drop?: string; leave?: boolean }>("settings-drag", ({ payload }) => {
        const { x, y, drop, leave } = payload;
        const over =
          !leave && x !== undefined && y !== undefined && !!sectionRef.current?.contains(document.elementFromPoint(x, y));
        setDragOver(over && !drop);
        if (drop && over) void take(dropConciergeImage(drop), "drop");
      }),
    );
    return () => void off.then((f) => f());
  }, [take]);

  const use = async () => {
    if (!editor) return;
    setBusy(true);
    const committed = await commitConciergeImage(editor.width, editor.height, editor.crop);
    setBusy(false);
    if (!committed) return note({ kind: "refused", reason: "unreadable" });
    setConciergeImage(committed);
    setEditor(null);
    onChange("own");
  };

  const cancel = () => {
    if (editor?.fresh) void discardConciergeImage();
    setEditor(null);
  };

  const adjust = () => {
    if (!image) return;
    note({ kind: "adjust" });
    setEditor({ src: image.src, width: image.info.width, height: image.info.height, crop: image.info.crop, fresh: false });
  };

  const htmlDrop = isTauri()
    ? {}
    : {
        onDragOver: (e: DragEvent) => {
          e.preventDefault();
          setDragOver(true);
        },
        onDragLeave: () => setDragOver(false),
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files[0];
          if (file) void take(stageMockFile(file), "drop");
        },
      };

  return (
    <section ref={sectionRef} className={dragOver ? "concierge-settings drag-over" : "concierge-settings"} {...htmlDrop}>
      <h2>{t("conciergeName")}</h2>
      <p className="settings-note">{t("conciergeSettingsNote")}</p>
      <div className="concierge-look-choices" role="radiogroup" aria-label={t("conciergeName")}>
        {(["owl", "penguin"] as const).map((option) => (
          <label key={option} className={option === look ? "concierge-look selected" : "concierge-look"}>
            <input type="radio" name="concierge-look" checked={option === look} onClick={() => note({ kind: "look" })} onChange={() => choose(option)} />
            <ConciergeGlyph look={option} size={40} />
            {LOOK_LABEL[option]()}
          </label>
        ))}
        {image ? (
          <label className={look === "own" ? "concierge-look selected" : "concierge-look"}>
            <input type="radio" name="concierge-look" checked={look === "own"} onClick={() => note({ kind: "look" })} onChange={() => choose("own")} />
            <OwnGlyph image={image} size={40} />
            {t("conciergeLookOwn")}
          </label>
        ) : (
          <button
            type="button"
            className={look === "own" ? "concierge-look concierge-look-empty selected" : "concierge-look concierge-look-empty"}
            onClick={pick}
            disabled={busy}
          >
            <span className="concierge-look-empty-square" aria-hidden="true">
              +
            </span>
            {t("conciergeLookOwn")}
          </button>
        )}
      </div>
      {look === "own" && !image && !editor && <p className="settings-note concierge-image-missing"><Phrase text={t("conciergeImageMissing")} /></p>}
      <div className="concierge-image-actions">
        {image ? (
          <>
            <button type="button" className="small" onClick={pick} disabled={busy}>
              {t("conciergeImageReplace")}
            </button>
            <button type="button" className="small" onClick={adjust} disabled={busy || !!editor}>
              {t("conciergeImageAdjust")}
            </button>
          </>
        ) : (
          <button type="button" className="small" onClick={pick} disabled={busy}>
            {t("conciergeImagePick")}
          </button>
        )}
        <span className="settings-note concierge-image-drop-hint">{t("conciergeImageDropHint")}</span>
      </div>
      {dragOver && <p className="concierge-image-drop-chip">{t("conciergeImageDropHere")}</p>}
      {refused && (
        <p className="judge-status judge-status-error concierge-image-refused" role="alert">
          <Phrase text={t(REFUSAL_TEXT[refused])} />
          <br />
          <KeptLine name={look === "own" ? t("conciergeLookOwn") : LOOK_LABEL[look]()} />
        </p>
      )}
      {editor && (
        <CropEditor
          editor={editor}
          onCrop={(crop) => setEditor({ ...editor, crop })}
          onUse={() => void use()}
          onCancel={cancel}
          busy={busy}
        />
      )}
      {!isTauri() && (
        <input
          ref={fileRef}
          type="file"
          accept="image/*,.heic,.heif"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void take(stageMockFile(file), "pick");
          }}
        />
      )}
    </section>
  );
}

/** That the look stays as it was, with its name kept whole on one line (a line broke inside 「自分の画像」) */
function KeptLine({ name }: { name: string }) {
  const { before, after } = splitAround(t("conciergeImageKept", MESSAGE_MARK), MESSAGE_MARK);
  return (
    <>
      {before && <Phrase text={before} />}
      <span className="concierge-image-name">{name}</span>
      {after && <Phrase text={after} />}
    </>
  );
}

/** The whole image in a box with the square over it: dragged with the pointer or the arrow keys, sized with the slider,
 * the wheel or +/- */
function CropEditor({
  editor,
  onCrop,
  onUse,
  onCancel,
  busy,
}: {
  editor: Editor;
  onCrop: (crop: Crop) => void;
  onUse: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const { width, height, crop } = editor;
  const shown = EDITOR_BOX / Math.max(width, height);
  const offsetX = (EDITOR_BOX - width * shown) / 2;
  const offsetY = (EDITOR_BOX - height * shown) / 2;
  const side = crop.size * Math.min(width, height) * shown;
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const cropRef = useRef(crop);
  cropRef.current = crop;

  // The wheel needs a listener that isn't passive to keep the page from scrolling
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = cropRef.current;
      onCrop(resizeCrop(c, c.size * Math.exp(e.deltaY * 0.002), width, height));
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [onCrop, width, height]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left - offsetX) / shown;
    const py = (e.clientY - rect.top - offsetY) / shown;
    const half = (crop.size * Math.min(width, height)) / 2;
    // Pressed outside the square: the square comes to the place first, then follows the pointer
    if (Math.abs(px - crop.x * width) > half || Math.abs(py - crop.y * height) > half) {
      onCrop(moveCrop(crop, px - crop.x * width, py - crop.y * height, width, height));
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const dx = (e.clientX - drag.current.x) / shown;
    const dy = (e.clientY - drag.current.y) / shown;
    drag.current = { x: e.clientX, y: e.clientY };
    onCrop(moveCrop(cropRef.current, dx, dy, width, height));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = Math.min(width, height) * 0.02;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[e.key]) {
      e.preventDefault();
      onCrop(moveCrop(crop, moves[e.key][0], moves[e.key][1], width, height));
    } else if (e.key === "+" || e.key === "=" || e.key === "-") {
      e.preventDefault();
      onCrop(resizeCrop(crop, crop.size * (e.key === "-" ? 1.1 : 1 / 1.1), width, height));
    }
  };

  // Opened below the choices: brought into view, so "Use this image" can be reached in a small window. Only the
  // settings' own scrolling pane is moved: scrollIntoView also scrolled the window's outer box, which has its overflow
  // hidden, and left the page blank after the editor closed
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current;
    const pane = el?.closest(".settings-content");
    if (!el || !pane) return;
    const below = el.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom;
    if (below > 0) pane.scrollBy({ top: Math.min(below + 8, el.getBoundingClientRect().top - pane.getBoundingClientRect().top) });
  }, [editor.src]);

  const preview = { src: editor.src, info: { width, height, crop } };
  return (
    <div ref={rootRef} className="concierge-crop">
      <h3 className="concierge-crop-title">{t("conciergeImageEditorTitle")}</h3>
      <p className="settings-note">{t("conciergeImageEditorHelp")}</p>
      <div className="concierge-crop-body">
        <div>
          <div
            ref={boxRef}
            className="concierge-crop-box"
            style={{ width: EDITOR_BOX, height: EDITOR_BOX }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <img
              src={editor.src}
              alt=""
              draggable={false}
              style={{ left: offsetX, top: offsetY, width: width * shown, height: height * shown }}
            />
            <div
              className="concierge-crop-square"
              role="group"
              tabIndex={0}
              aria-label={t("conciergeImageEditorSquare")}
              onKeyDown={onKeyDown}
              style={{
                left: offsetX + crop.x * width * shown - side / 2,
                top: offsetY + crop.y * height * shown - side / 2,
                width: side,
                height: side,
              }}
            />
          </div>
          <label className="concierge-crop-size">
            {t("conciergeImageSize")}
            <input
              type="range"
              min={MIN_CROP}
              max={1}
              step={0.01}
              value={crop.size}
              onChange={(e) => onCrop(resizeCrop(crop, Number(e.target.value), width, height))}
            />
          </label>
        </div>
        <div className="concierge-crop-preview">
          <p className="settings-note">{t("conciergeImagePreview")}</p>
          <figure className="concierge-crop-preview-place">
            <div className="concierge-crop-preview-garden">
              <OwnGlyph image={preview} size={PREVIEW_SIZES.garden} />
            </div>
            <figcaption>{t("tabGardenLabel")}</figcaption>
          </figure>
          <figure className="concierge-crop-preview-place">
            <div className="concierge-crop-preview-row">
              <OwnGlyph image={preview} size={PREVIEW_SIZES.row} />
              <span className="name">{t("conciergeName")}</span>
            </div>
            <figcaption>{t("tabPerchLabel")}</figcaption>
          </figure>
          <figure className="concierge-crop-preview-place">
            <OwnGlyph image={preview} size={PREVIEW_SIZES.card} />
            <figcaption>{t("tabSettingsLabel")}</figcaption>
          </figure>
        </div>
      </div>
      <div className="concierge-crop-actions">
        <button type="button" className="small concierge-crop-use" onClick={onUse} disabled={busy}>
          {t("conciergeImageUse")}
        </button>
        <button type="button" className="small" onClick={onCancel} disabled={busy}>
          {t("conciergeImageCancel")}
        </button>
      </div>
    </div>
  );
}
