// The box by a selection in the report window (docs/design/reports.md "The box by the selection"): a comment
// field with the caret in it, Copy, attach and confirm, right by the selected text and never over it
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MdCheck, MdContentCopy } from "react-icons/md";
import { t } from "@/lib/i18n";
import { boxPlace, BOX_GAP, type Rect } from "@/lib/report-box";
import { confirmsByEnter, type ReportComment } from "@/lib/reports";
import { AttachButton, AttachmentList, DropHint, type PickKind } from "./report-attachments";
import type { AttachmentsState } from "./use-report-attachments";

// Long enough to be seen after looking up from the button (a user-reviewer's shot 1–2 s after the press found 1.5 s gone)
const COPIED_MS = 3000;
const COPY_FAILED_MS = 5000;
const COPY_GAP = 6;
const COPY_BOX_GAP = 12;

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
      const sel = { top: box.sel.top + dy, bottom: box.sel.bottom + dy, left: box.sel.left + host.left, right: box.sel.right + host.left };
      const a0 = areaOf();
      const area = a0;
      el.style.width = `${boxPlace(sel, area, 0).width}px`;
      const h = el.offsetHeight;
      // The box keeps COPY_BOX_GAP clear of the Copy button, which sits at the selection's last line
      const btn = copyBtn.current;
      const rects = box.range.getClientRects();
      const last = rects[rects.length - 1];
      const btnTop = btn && last ? last.top + last.height / 2 - btn.offsetHeight / 2 : sel.bottom;
      const btnBottom = btnTop + (btn?.offsetHeight ?? 0);
      const belowTop = Math.max(sel.bottom + BOX_GAP, btnBottom + COPY_BOX_GAP);
      const p = boxPlace(sel, area, h + (belowTop - sel.bottom - BOX_GAP));
      if (!side.current) side.current = p.side;
      const top = side.current === "above" ? Math.min(sel.top - BOX_GAP, btnTop - COPY_BOX_GAP) - h : belowTop;
      el.style.top = `${top - dy}px`;
      el.style.left = `${p.left - host.left}px`;
      el.style.visibility = "visible";
      // Copy sits just right of the selected text's last line, or left of its start when the right has no room
      if (btn && last) {
        const w = Math.max(btn.offsetWidth, 120);
        const fitsRight = last.right + COPY_GAP + w <= a0.right - 4;
        const left = fitsRight ? last.right + COPY_GAP : last.left - COPY_GAP - btn.offsetWidth;
        btn.style.left = `${left - host.left}px`;
        btn.style.top = `${btnTop - dy}px`;
        btn.style.visibility = "visible";
      }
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
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        onClose("esc");
      }}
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
          // The caret moved here from the report, so ⌘C with nothing selected in the field copies the selected text, as
          // it would have before the box opened
          const f = e.currentTarget;
          if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c" && f.selectionStart === f.selectionEnd) {
            e.preventDefault();
            void copy();
          }
        }}
      />
      {/* That it copied takes this line's place for a moment: inside the box, nothing moves or is covered */}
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
    <button
      ref={copyBtn}
      type="button"
      className="report-secondary report-small report-copy report-copy-by-selection"
      style={{ visibility: "hidden" }}
      aria-label={t("reportBoxCopy")}
      onClick={() => void copy()}
    >
      {copied === "copied" ? <MdCheck aria-hidden="true" /> : <MdContentCopy aria-hidden="true" />}
      {copied === "copied" ? t("reportCopied") : t("reportBoxCopy")}
    </button>
    </>
  );
}
