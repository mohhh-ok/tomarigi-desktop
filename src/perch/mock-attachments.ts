// The browser mock's attachments (`?mock=1&view=report&mockReport=attachments…`, docs/design/reports.md "Attachments
// (R14)"): one image; an image, a PDF, a folder, one copying and a refusal; the same while files are dragged over the
// note; and the withdrawn window with them
import type { ReportDraft } from "@/lib/reports";
import type { Attachment, AttachTarget, Refused } from "@/lib/report-attachments";
import type { Copying, ThumbOf } from "./report-attachments";

const IMAGE: Attachment = { id: "pasted-20261203-161204.png", name: "pasted-20261203-161204.png", bytes: 182_344, type: "image/png" };
const PDF: Attachment = { id: "scan timings (cold cache).pdf", name: "scan timings (cold cache).pdf", bytes: 1_843_200, type: "application/pdf" };
const FOLDER: Attachment = { id: "logs", name: "logs", bytes: 9_431_221, type: "inode/directory", dir: { files: 12 } };

/** A small picture drawn in the page, as a blob URL (the report window's CSP lets only blob: images in) */
const mockThumb: ThumbOf = async () => {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const g = canvas.getContext("2d");
  if (!g) return undefined;
  g.fillStyle = "#2b4a6b";
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = "#e8c27e";
  g.fillRect(8, 40, 12, 16);
  g.fillRect(26, 28, 12, 28);
  g.fillRect(44, 14, 12, 42);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  return blob ? URL.createObjectURL(blob) : undefined;
};

export function mockAttachments(kind: string): {
  draft: ReportDraft;
  state: { copying?: (Copying & { target: AttachTarget })[]; refused?: Record<string, Refused[]>; dragOver?: string; thumbOf: ThumbOf };
} {
  const one = kind === "attachments-one";
  const draft: ReportDraft = {
    comments: [
      {
        id: "c1",
        quote: "2.4 s",
        comment: "Is this with the cache cold on purpose? Here is what I see.",
        heading: "# Speed of the session scan",
        startLine: 3,
        endLine: 3,
        order: 40,
        attachments: one ? [IMAGE] : [IMAGE, PDF],
      },
      {
        id: "c2",
        quote: "keep the tail cache warm across polls",
        comment: "Yes, do this first.",
        heading: "## What to do",
        startLine: 15,
        endLine: 15,
        order: 220,
      },
    ],
    note: one ? "" : "Looks right. The logs from this morning are attached.",
    noteAttachments: one ? [] : [FOLDER],
  };
  if (one) return { draft, state: { thumbOf: mockThumb } };
  return {
    draft,
    state: {
      copying:
        kind === "attachments-withdrawn"
          ? []
          : [{ id: "screen recording.mov", name: "screen recording.mov", bytes: 412_000_000, copied: 164_800_000, target: "note" }],
      refused: kind === "attachments-withdrawn" ? {} : { "comment:c2": [{ name: "full-backup.tar", failed: "too-large" }] },
      dragOver: kind === "attachments-drop" ? "note" : undefined,
      thumbOf: mockThumb,
    },
  };
}
