// Attaching files in the report window (docs/design/reports.md "Attachments (R14)"): a drop (its place told by the app,
// as Tauri takes every drag before the page), the picker button, and pasting. The copies are made by the app;
// here the window keeps which comment or the note each belongs to, and how far each copy has got
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listenHere } from "@/lib/window-events";
import { attachmentsOf, withAttachment, withoutAttachment, type ReportDraft } from "@/lib/reports";
import { dropTarget, isRefused, pastedName, targetKey, type AttachFailure, type AttachTarget, type Planned, type Refused } from "@/lib/report-attachments";
import { emptyBook, ended, planned as plannedStep, progressed, removed, type Copying, type CopyBook, type Effect } from "@/lib/report-copies";
import type { PickKind, ThumbOf } from "./report-attachments";
import { mockMediaAttachment } from "./mock-reports";

type Source = { drop: string } | { pick: true | "files" | "folders" } | { clipboard: true } | { media: string; alt: string };

// While copies run, how often the app is asked where each is
const STATUS_EVERY_MS = 1000;

export interface AttachmentsState {
  copying: (target: AttachTarget) => Copying[];
  refused: (target: AttachTarget) => Refused[];
  busy: boolean;
  dragOver: string | null;
  // A media of the report being dragged (R15): the target under it, outlined as for files, and the drop
  hover: (target: AttachTarget | undefined) => void;
  attachMedia: (target: AttachTarget, media: { file: string; alt: string }) => void;
  pick: (target: AttachTarget, kind: PickKind) => void;
  remove: (target: AttachTarget, id: string) => void;
  thumbOf: ThumbOf;
}

export function useReportAttachments({
  id,
  mock,
  withdrawn,
  endingRef,
  draftRef,
  setDraft,
  mockState,
}: {
  id: string;
  mock: boolean;
  withdrawn: boolean;
  // A send or close is running: a file attached now would never reach the agent
  endingRef: React.MutableRefObject<boolean>;
  draftRef: React.MutableRefObject<ReportDraft>;
  setDraft: React.Dispatch<React.SetStateAction<ReportDraft>>;
  mockState?: { copying?: Copying[]; refused?: Record<string, Refused[]>; dragOver?: string; thumbOf?: ThumbOf };
}): AttachmentsState {
  const [copying, setCopying] = useState<Copying[]>(mockState?.copying ?? []);
  const [refused, setRefused] = useState<Record<string, Refused[]>>(mockState?.refused ?? {});
  const [dragOver, setDragOver] = useState<string | null>(mockState?.dragOver ?? null);
  // Changed at once, not at the next render: a copy's end can come between the answer that names it and that render
  const book = useRef<CopyBook>(emptyBook(mockState?.copying));

  const step = useCallback(
    (next: { book: CopyBook; effects: Effect[] } | CopyBook) => {
      const result = "book" in next ? next : { book: next, effects: [] };
      book.current = result.book;
      setCopying(result.book.copying);
      for (const e of result.effects) {
        if ("attach" in e) setDraft((d) => withAttachment(d, e.attach.target, e.attach.attachment));
        else {
          const key = targetKey(e.refuse.target);
          setRefused((r) => ({ ...r, [key]: [...(r[key] ?? []), e.refuse.refused] }));
        }
      }
    },
    [setDraft],
  );

  const soFar = () =>
    attachmentsOf(draftRef.current).reduce((n, a) => n + a.bytes, 0) + book.current.copying.reduce((n, c) => n + c.bytes, 0);

  // The why-lines under a place are those of its latest attach
  const clearRefused = (target: AttachTarget) => setRefused((r) => ({ ...r, [targetKey(target)]: [] }));

  const attach = useCallback(
    async (target: AttachTarget, source: Source): Promise<Planned[]> => {
      if (withdrawn || endingRef.current) return [];
      if (mock) {
        console.info("[mock] attach", targetKey(target), JSON.stringify(source));
        // A media of the report shows its row in the mock as the app would, so a drop can be seen there (R15)
        if ("media" in source) {
          const answer: Planned[] = [mockMediaAttachment(source.media, source.alt, soFar())];
          step(plannedStep(book.current, target, answer));
          step(ended(book.current, (answer[0] as { id: string }).id, "done"));
          return answer;
        }
        return [];
      }
      const answer = await invoke<Planned[]>("reports_attach", { id, source, soFar: soFar() });
      if (answer.length > 0) clearRefused(target);
      step(plannedStep(book.current, target, answer));
      return answer;
    },
    // soFar reads refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, mock, step, withdrawn],
  );

  const attachBytes = useCallback(
    async (target: AttachTarget, file: File) => {
      if (endingRef.current) return;
      const name = pastedName(file.type, new Date());
      const bytes = new Uint8Array(await file.arrayBuffer());
      const answer = await invoke<Planned[]>("reports_attach_bytes", bytes, {
        headers: { "x-report": id, "x-name": encodeURIComponent(name), "x-type": file.type, "x-so-far": String(soFar()) },
      });
      clearRefused(target);
      // Written before the answer, so each accepted one is in place already
      const effects: Effect[] = answer.map((a) =>
        isRefused(a) ? { refuse: { target, refused: a } } : { attach: { target, attachment: a } },
      );
      step({ book: book.current, effects });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, step],
  );

  // The copies' progress, end and failure (report_attach.rs start_copies)
  useEffect(() => {
    if (mock) return;
    const offs = [
      listenHere<{ id: string; copied: number }>("report-attach-progress", (e) =>
        step(progressed(book.current, e.payload.id, e.payload.copied)),
      ),
      listenHere<{ id: string }>("report-attach-done", (e) => step(ended(book.current, e.payload.id, "done"))),
      listenHere<{ id: string; reason: AttachFailure }>("report-attach-failed", (e) =>
        step(ended(book.current, e.payload.id, e.payload.reason)),
      ),
    ];
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, [mock, step]);

  // While copies run, and only then, the app is asked where each is, so one whose end was missed doesn't stay
  // "copying" (reports_attach_status)
  const running = copying.length > 0;
  useEffect(() => {
    if (mock || !running) return;
    const timer = setInterval(() => {
      const atts = book.current.copying.map((c) => c.id);
      if (atts.length === 0) return;
      void invoke<Record<string, "done" | "copying" | "gone">>("reports_attach_status", { id, atts }).then((states) => {
        for (const [att, state] of Object.entries(states)) {
          if (state === "done") step(ended(book.current, att, "done"));
          else if (state === "gone") step(ended(book.current, att, "unreadable"));
        }
      });
    }, STATUS_EVERY_MS);
    return () => clearInterval(timer);
  }, [id, mock, running, step]);

  // Dragging files over the window and dropping them (report_attach.rs on_drag): the place is in CSS pixels
  useEffect(() => {
    if (mock) return;
    const off = listenHere<{ x?: number; y?: number; drop?: string; leave?: boolean; media?: unknown }>("report-drag", (e) => {
      // The report's own media brought back from outside the window: useReportMediaDrag takes it
      if (e.payload.media) return;
      const { x, y, drop, leave } = e.payload;
      if (leave || withdrawn || endingRef.current || x === undefined || y === undefined) return setDragOver(null);
      const target = dropTarget(document.elementFromPoint(x, y));
      setDragOver(target && !drop ? targetKey(target) : null);
      if (target && drop) void attach(target, { drop });
    });
    return () => void off.then((f) => f());
  }, [attach, mock, withdrawn]);

  // Pasting: text pastes as before; files copied in the file manager are read by the app as paths, and an image with no file
  // behind it (a screenshot) is sent as bytes. In a comment's field it goes to that comment, in a secret field nowhere,
  // anywhere else to the note
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      // WebKitGTK may give files copied in the file manager only as their file:// URIs, not as File objects
      const copiedFiles = files.length > 0 || /^file:\/\//m.test(e.clipboardData?.getData("text/uri-list") ?? "");
      const target = dropTarget(document.activeElement);
      if (!copiedFiles || !target || withdrawn) return;
      e.preventDefault();
      if (endingRef.current) return;
      void attach(target, { clipboard: true }).then((answer) => {
        if (answer.length > 0 || mock) return;
        const image = files.find((f) => f.type.startsWith("image/"));
        if (image) void attachBytes(target, image);
      });
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [attach, attachBytes, mock, withdrawn]);

  const pick = useCallback(
    (target: AttachTarget, kind: PickKind) => void attach(target, { pick: kind === "any" ? true : kind }),
    [attach],
  );

  const hover = useCallback(
    (target: AttachTarget | undefined) => setDragOver(target && !withdrawn ? targetKey(target) : null),
    [withdrawn],
  );
  const attachMedia = useCallback(
    (target: AttachTarget, media: { file: string; alt: string }) => {
      setDragOver(null);
      void attach(target, { media: media.file, alt: media.alt });
    },
    [attach],
  );

  const remove = useCallback(
    (target: AttachTarget, att: string) => {
      if (book.current.copying.some((c) => c.id === att)) {
        if (!mock) void invoke("reports_attach_cancel", { id, att });
        step(removed(book.current, att));
        return;
      }
      setDraft((d) => withoutAttachment(d, target, att));
    },
    [id, mock, setDraft, step],
  );

  const thumbOf = useMemo<ThumbOf>(
    () =>
      mockState?.thumbOf ??
      (async (a) => {
        try {
          const bytes = await invoke<ArrayBuffer>("reports_attachment", { id, att: a.id });
          return URL.createObjectURL(new Blob([bytes], { type: a.type }));
        } catch {
          return undefined;
        }
      }),
    [id, mockState?.thumbOf],
  );

  return {
    copying: (target) => copying.filter((c) => targetKey(c.target) === targetKey(target)),
    refused: (target) => refused[targetKey(target)] ?? [],
    busy: copying.length > 0,
    dragOver,
    hover,
    attachMedia,
    pick,
    remove,
    thumbOf,
  };
}
