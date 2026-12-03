// Attaching files in the report window (docs/design/reports.md "Attachments (R14)"): a drop (its place told by the dev
// run, as Tauri takes every drag before the page), the picker button, and pasting. The copies are made by the dev run;
// here the window keeps which comment or the note each belongs to, and how far each copy has got
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { attachmentsOf, withAttachment, withoutAttachment, type ReportDraft } from "@/lib/reports";
import {
  dropTarget,
  isRefused,
  pastedName,
  targetKey,
  type Attachment,
  type AttachTarget,
  type Planned,
  type Refused,
} from "@/lib/report-attachments";
import type { Copying, ThumbOf } from "./report-attachments";

type Source = { drop: string } | { pick: true } | { clipboard: true };

interface CopyingAt extends Copying {
  target: AttachTarget;
  type?: string;
}

export interface AttachmentsState {
  copying: (target: AttachTarget) => Copying[];
  refused: (target: AttachTarget) => Refused[];
  busy: boolean;
  dragOver: string | null;
  pick: (target: AttachTarget) => void;
  remove: (target: AttachTarget, id: string) => void;
  thumbOf: ThumbOf;
}

export function useReportAttachments({
  id,
  mock,
  withdrawn,
  draftRef,
  setDraft,
  mockState,
}: {
  id: string;
  mock: boolean;
  withdrawn: boolean;
  draftRef: React.MutableRefObject<ReportDraft>;
  setDraft: React.Dispatch<React.SetStateAction<ReportDraft>>;
  mockState?: { copying?: CopyingAt[]; refused?: Record<string, Refused[]>; dragOver?: string; thumbOf?: ThumbOf };
}): AttachmentsState {
  const [copying, setCopying] = useState<CopyingAt[]>(mockState?.copying ?? []);
  const [refused, setRefused] = useState<Record<string, Refused[]>>(mockState?.refused ?? {});
  const [dragOver, setDragOver] = useState<string | null>(mockState?.dragOver ?? null);
  const copyingRef = useRef(copying);
  copyingRef.current = copying;
  // A copy can end before the answer that named it comes back
  const doneEarly = useRef(new Set<string>());
  const failedEarly = useRef(new Map<string, Refused["failed"]>());

  const soFar = () =>
    attachmentsOf(draftRef.current).reduce((n, a) => n + a.bytes, 0) + copyingRef.current.reduce((n, c) => n + c.bytes, 0);

  const take = useCallback(
    (target: AttachTarget, planned: Planned[]) => {
      const key = targetKey(target);
      const refusedNow = planned.filter(isRefused);
      const accepted = planned.filter((p): p is Attachment => !isRefused(p));
      setRefused((r) => ({ ...r, [key]: refusedNow }));
      const ready: Attachment[] = [];
      const failed: Refused[] = [];
      const running: Attachment[] = [];
      for (const a of accepted) {
        const why = failedEarly.current.get(a.id);
        if (doneEarly.current.delete(a.id)) ready.push(a);
        else if (why && failedEarly.current.delete(a.id)) failed.push({ name: a.name, failed: why });
        else running.push(a);
      }
      if (ready.length > 0) setDraft((d) => ready.reduce((acc, a) => withAttachment(acc, target, a), d));
      if (failed.length > 0) setRefused((r) => ({ ...r, [key]: [...(r[key] ?? []), ...failed] }));
      if (running.length > 0)
        setCopying((c) => [...c, ...running.map((a) => ({ ...a, copied: 0, target }))]);
    },
    [setDraft],
  );

  const attach = useCallback(
    async (target: AttachTarget, source: Source): Promise<Planned[]> => {
      if (withdrawn) return [];
      if (mock) {
        console.info("[mock] attach", targetKey(target), source);
        return [];
      }
      const planned = await invoke<Planned[]>("reports_attach", { id, source, soFar: soFar() });
      take(target, planned);
      return planned;
    },
    // soFar reads refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, mock, take, withdrawn],
  );

  const attachBytes = useCallback(
    async (target: AttachTarget, file: File) => {
      const name = pastedName(file.type, new Date());
      const bytes = new Uint8Array(await file.arrayBuffer());
      const planned = await invoke<Planned[]>("reports_attach_bytes", bytes, {
        headers: { "x-report": id, "x-name": encodeURIComponent(name), "x-type": file.type, "x-so-far": String(soFar()) },
      });
      const key = targetKey(target);
      setRefused((r) => ({ ...r, [key]: planned.filter(isRefused) }));
      const accepted = planned.filter((p): p is Attachment => !isRefused(p));
      if (accepted.length > 0) setDraft((d) => accepted.reduce((acc, a) => withAttachment(acc, target, a), d));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, setDraft],
  );

  // The copies' progress, end and failure (report_attach.rs start_copies)
  useEffect(() => {
    if (mock) return;
    const offs = [
      listen<{ id: string; copied: number }>("report-attach-progress", (e) =>
        setCopying((c) => c.map((x) => (x.id === e.payload.id ? { ...x, copied: e.payload.copied } : x))),
      ),
      listen<{ id: string }>("report-attach-done", (e) => {
        const c = copyingRef.current.find((x) => x.id === e.payload.id);
        if (!c) return void doneEarly.current.add(e.payload.id);
        const { target, copied: _copied, ...rest } = c;
        setCopying((list) => list.filter((x) => x.id !== c.id));
        setDraft((d) => withAttachment(d, target, rest));
      }),
      listen<{ id: string; reason: Refused["failed"] }>("report-attach-failed", (e) => {
        const c = copyingRef.current.find((x) => x.id === e.payload.id);
        if (!c) return void failedEarly.current.set(e.payload.id, e.payload.reason);
        const key = targetKey(c.target);
        setCopying((list) => list.filter((x) => x.id !== c.id));
        setRefused((r) => ({ ...r, [key]: [...(r[key] ?? []), { name: c.name, failed: e.payload.reason }] }));
      }),
    ];
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, [mock, setDraft]);

  // Dragging files over the window and dropping them (report_attach.rs on_drag): the place is in CSS pixels
  useEffect(() => {
    if (mock) return;
    const off = listen<{ x?: number; y?: number; drop?: string; leave?: boolean }>("report-drag", (e) => {
      const { x, y, drop, leave } = e.payload;
      if (leave || withdrawn || x === undefined || y === undefined) return setDragOver(null);
      const target = dropTarget(document.elementFromPoint(x, y));
      if (drop) {
        setDragOver(null);
        void attach(target, { drop });
      } else setDragOver(targetKey(target));
    });
    return () => void off.then((f) => f());
  }, [attach, mock, withdrawn]);

  // Pasting: text pastes as before; files copied in Finder are read by the dev run as paths, and an image with no file
  // behind it (a screenshot) is sent as bytes. In a comment's field it goes to that comment, anywhere else to the note
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length === 0 || withdrawn) return;
      e.preventDefault();
      const target = dropTarget(document.activeElement);
      void attach(target, { clipboard: true }).then((planned) => {
        if (planned.length > 0 || mock) return;
        const image = files.find((f) => f.type.startsWith("image/"));
        if (image) void attachBytes(target, image);
      });
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [attach, attachBytes, mock, withdrawn]);

  const pick = useCallback((target: AttachTarget) => void attach(target, { pick: true }), [attach]);

  const remove = useCallback(
    (target: AttachTarget, att: string) => {
      if (copyingRef.current.some((c) => c.id === att)) {
        if (!mock) void invoke("reports_attach_cancel", { id, att });
        setCopying((list) => list.filter((x) => x.id !== att));
        return;
      }
      setDraft((d) => withoutAttachment(d, target, att));
    },
    [id, mock, setDraft],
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
    pick,
    remove,
    thumbOf,
  };
}
