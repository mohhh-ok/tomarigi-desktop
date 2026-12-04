// The box by a selection in the report window (docs/design/reports.md "The box by the selection"): a comment
// field with the caret in it, Copy, attach and confirm, right by the selected text and never over it
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MdCheck, MdContentCopy } from "react-icons/md";
import { t } from "@/lib/i18n";
import { boxPlace, boxTop, copyPlace, type Rect } from "@/lib/report-box";
import { anchorRect } from "@/lib/report-part";
import { confirmsByEnter, type ReportComment } from "@/lib/reports";
import { AttachButton, AttachmentList, DropHint, type PickKind } from "./report-attachments";
import type { AttachmentsState } from "./use-report-attachments";

// Long enough to be seen after looking up from the button: 1.5 s was gone 1–2 s after the press
const COPIED_MS = 3000;
const COPY_FAILED_MS = 5000;
const BY_SELECTION_COPY = "report-copy-by-selection";
/** The box and its Copy button: a press or a selection in them isn't one in the report */
export const BY_SELECTION = `.report-selection-box, .${BY_SELECTION_COPY}`;

export interface Box {
  id: string;
  quote: string;
  /** The selected text as it was, new lines kept, for Copy */
  raw: string;
  order: number;
  heading?: string;
  startLine?: number;
  endLine?: number;
  /** The selection's rectangle in the report body's content (scrolled with it) */
  sel: Rect;
  /** Its last line's, the same way: taken when it is selected, since marking the comment's text rewrites the text
   * nodes under `range` */
  last: Rect;
  /** A new comment made by dropping a media on a part (R15): the line it was dropped on, which the box is placed by
   * when the part is too tall for the box to fit above or below it */
  at?: Rect;
  /** No Copy: nothing was selected by the user */
  noCopy?: boolean;
  range: Range;
}

export type BoxClose = "confirm" | "esc";

export function SelectionBox({
  box,
  comment,
  attach,
  bodyRef,
  areaOf,
  onText,
  onPick,
  onPasteFiles,
  onCopy,
  onClose,
}: {
  box: Box;
  /** The comment in the draft, once something is written or attached */
  comment?: ReportComment;
  attach: AttachmentsState;
  bodyRef: React.RefObject<HTMLElement | null>;
  /** The part of the window the report is seen in, in the viewport's coordinates */
  areaOf: () => Rect;
  onText: (text: string) => void;
  onPick: (kind: PickKind) => void;
  onPasteFiles: () => void;
  onCopy: () => Promise<boolean>;
  onClose: (how: BoxClose) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const side = useRef<"below" | "above" | null>(null);
  const anchor = useRef<"sel" | "at" | null>(null);
  const copyBtn = useRef<HTMLButtonElement>(null);
  // What the last Copy did, said for a moment in the line under the field
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const target = { comment: box.id };

  // Placed before it is painted: the side is chosen once, and kept as the box grows (more lines, attachments), so a box
  // above the text grows upwards and never over it
  useLayoutEffect(() => {
    const el = ref.current;
    const body = bodyRef.current;
    if (!el || !body) return;
    const place = () => {
      const host = body.getBoundingClientRect();
      const dy = host.top - body.scrollTop;
      const toView = (r: Rect) => ({ top: r.top + dy, bottom: r.bottom + dy, left: r.left + host.left, right: r.right + host.left });
      const area = areaOf();
      const btn = copyBtn.current;
      const copy = btn ? copyPlace(toView(box.last), area, btn.offsetWidth, btn.offsetHeight) : undefined;
      if (btn && copy) {
        btn.style.left = `${copy.left - host.left}px`;
        btn.style.top = `${copy.top - dy}px`;
        btn.style.visibility = "visible";
      }
      el.style.width = `${boxPlace(toView(box.sel), area, 0).width}px`;
      const h = el.offsetHeight;
      // Chosen once with the side: the box keeps to what it opened by as it grows
      const whole = toView(box.sel);
      if (!anchor.current) anchor.current = box.at && anchorRect(whole, toView(box.at), area, h) !== whole ? "at" : "sel";
      const sel = anchor.current === "at" && box.at ? toView(box.at) : whole;
      const p = boxPlace(sel, area, h, copy);
      side.current ??= p.side;
      el.style.top = `${boxTop(sel, h, side.current, copy) - dy}px`;
      el.style.left = `${p.left - host.left}px`;
      el.style.visibility = "visible";
      return p.scroll;
    };
    const scroll = place();
    field.current?.focus({ preventScroll: true });
    if (scroll) el.scrollIntoView({ block: "nearest" });
    const seen = new ResizeObserver(() => place());
    seen.observe(el);
    if (copyBtn.current) seen.observe(copyBtn.current);
    return () => seen.disconnect();
    // The box is made again for each selection (keyed by its id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Esc closes the box wherever the focus is in the window: a press on the box's padding leaves it on the body
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      closeRef.current("esc");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!copied) return;
    // A failure stays longer: it asks the user to do something
    const timer = setTimeout(() => setCopied(null), copied === "failed" ? COPY_FAILED_MS : COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const grow = () => {
    const f = field.current;
    if (!f) return;
    f.style.height = "auto";
    f.style.height = `${f.scrollHeight + 2}px`;
  };

  const copy = async () => {
    setCopied((await onCopy()) ? "copied" : "failed");
    field.current?.focus({ preventScroll: true });
  };

  const dropping = attach.dragOver === `comment:${box.id}`;
  return (
    <>
      <div
        ref={ref}
        className={`report-selection-box${dropping ? " report-drop-target" : ""}`}
        role="group"
        aria-label={t("reportBoxLabel")}
        data-attach-target={`comment:${box.id}`}
        style={{ visibility: "hidden" }}
      >
        {dropping && <DropHint text={t("reportAttachDropComment")} />}
        <textarea
          ref={field}
          className="report-comment-input report-selection-box-field"
          value={comment?.comment ?? ""}
          placeholder={t("reportCommentPlaceholder")}
          rows={2}
          aria-describedby={`report-box-keys-${box.id}`}
          onChange={(e) => {
            onText(e.target.value);
            grow();
          }}
          onPaste={(e) => {
            // The window's paste handler attaches files to this box's comment, which must be in the draft by then
            if ((e.clipboardData?.files.length ?? 0) > 0 || /^file:\/\//m.test(e.clipboardData?.getData("text/uri-list") ?? ""))
              onPasteFiles();
          }}
          onKeyDown={(e) => {
            if (confirmsByEnter(e)) {
              e.preventDefault();
              onClose("confirm");
              return;
            }
            // The caret moved here from the report, so ⌘C with nothing selected in the field copies the selected text,
            // as it would have before the box opened
            const f = e.currentTarget;
            if (!box.noCopy && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c" && f.selectionStart === f.selectionEnd) {
              e.preventDefault();
              void copy();
            }
          }}
        />
        {/* A failed Copy takes this line's place for a moment: inside the box, nothing moves or is covered */}
        <span
          id={`report-box-keys-${box.id}`}
          className={`report-note-keys${copied === "failed" ? " report-box-copy-failed" : ""}`}
          role="status"
        >
          {copied === "failed" ? t("reportBoxCopyFailed") : t("reportBoxKeys")}
        </span>
        <AttachmentList
          attachments={comment?.attachments ?? []}
          copying={attach.copying(target)}
          refused={attach.refused(target)}
          locked={false}
          thumbOf={attach.thumbOf}
          onRemove={(att) => attach.remove(target, att)}
        />
        <div className="report-selection-box-tools">
          <AttachButton small onPick={onPick} />
          <button type="button" className="report-primary report-small report-selection-box-confirm" onClick={() => onClose("confirm")}>
            {t("reportBoxConfirm")}
          </button>
        </div>
      </div>
      {!box.noCopy && (
        <button
          ref={copyBtn}
          type="button"
          className={`report-secondary report-small report-copy ${BY_SELECTION_COPY}`}
          style={{ visibility: "hidden" }}
          aria-label={t("reportBoxCopy")}
          onClick={() => void copy()}
        >
          {copied === "copied" ? <MdCheck aria-hidden="true" /> : <MdContentCopy aria-hidden="true" />}
          {copied === "copied" ? t("reportCopied") : t("reportBoxCopy")}
        </button>
      )}
    </>
  );
}
