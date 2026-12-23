// A report's attachments (docs/design/reports.md "Attachments (R14)"): what counts as written, what the agent gets, what
// "Copy all" says, where a drop or paste goes, and how a row reads
import { describe, expect, test } from "bun:test";
import {
  attachmentsOf,
  copyAllText,
  hasWriting,
  sentResult,
  withAttachment,
  withoutAttachment,
  type ReportDraft,
} from "../src/lib/reports.ts";
import { dropTarget, formatBytes, pastedName, type Attachment } from "../src/lib/report-attachments.ts";
import { SECRET_FIELD } from "../src/lib/report-marks.ts";

const png: Attachment = { id: "shot.png", name: "shot.png", bytes: 48213, type: "image/png" };
const logs: Attachment = { id: "logs", name: "logs", bytes: 920114, type: "inode/directory", dir: { files: 12 } };
const comment = { id: "c1", quote: "2.4 s", comment: "", heading: "## Results", startLine: 3, endLine: 3, order: 10 };
const empty: ReportDraft = { comments: [], note: "" };

describe("what counts as written", () => {
  test("an attachment alone can be sent", () => {
    expect(hasWriting(empty)).toBe(false);
    expect(hasWriting({ ...empty, noteAttachments: [png] })).toBe(true);
    expect(hasWriting({ comments: [{ ...comment, attachments: [png] }], note: "" })).toBe(true);
    expect(hasWriting({ comments: [comment], note: "" })).toBe(false);
  });

  test("attachments go into their comment or the note, and come out again", () => {
    const one = withAttachment({ comments: [comment], note: "" }, { comment: "c1" }, png);
    const two = withAttachment(one, "note", logs);
    expect(two.comments[0].attachments).toEqual([png]);
    expect(two.noteAttachments).toEqual([logs]);
    expect(attachmentsOf(two)).toEqual([png, logs]);
    expect(withoutAttachment(two, { comment: "c1" }, "shot.png").comments[0].attachments).toEqual([]);
    expect(withoutAttachment(two, "note", "logs").noteAttachments).toEqual([]);
  });

  test("a deleted comment brought back has its attachments, since they live in it", () => {
    const draft: ReportDraft = { comments: [{ ...comment, attachments: [png] }], note: "" };
    const removed = draft.comments[0];
    const after = { ...draft, comments: [] };
    expect(attachmentsOf({ ...after, comments: [removed] })).toEqual([png]);
  });
});

describe("what the agent gets", () => {
  test("each attachment with its comment or the note, by id until the dev run puts the path", () => {
    const draft: ReportDraft = { comments: [{ ...comment, comment: "see", attachments: [png] }], note: "n", noteAttachments: [logs] };
    const r = sentResult("T", "r.md", draft);
    expect(r.comments[0]).toEqual({
      quote: "2.4 s",
      comment: "see",
      heading: "## Results",
      startLine: 3,
      endLine: 3,
      attachments: [{ id: "shot.png", name: "shot.png", bytes: 48213, type: "image/png" }],
    });
    expect(r.noteAttachments).toEqual([{ id: "logs", name: "logs", bytes: 920114, type: "inode/directory", files: 12 }]);
  });

  test("no attachments, no keys", () => {
    const r = sentResult("T", "r.md", { comments: [{ ...comment, comment: "c" }], note: "" });
    expect("attachments" in r.comments[0]).toBe(false);
    expect("noteAttachments" in r).toBe(false);
  });
});

describe("Copy all", () => {
  const words = { attachments: (n: string) => `Attached: ${n}`, gone: "Deleted when this window closes.", secrets: [] };

  test("says which secrets were saved, a line each", () => {
    const draft: ReportDraft = { comments: [], note: "n" };
    expect(copyAllText("T", draft, { ...words, secrets: ["a: saved", "b: not saved"] })).toBe("# T\n\nn\n\n- a: saved\n- b: not saved");
  });

  test("names the attachments under their comment and the note, then says they go", () => {
    const draft: ReportDraft = { comments: [{ ...comment, comment: "see", attachments: [png] }], note: "n", noteAttachments: [logs] };
    expect(copyAllText("T", draft, words)).toBe(
      "# T\n\n> 2.4 s (L3)\n\nsee\n\nAttached: shot.png\n\nn\n\nAttached: logs/\n\nDeleted when this window closes.",
    );
  });

  test("without attachments it is as before", () => {
    const draft: ReportDraft = { comments: [{ ...comment, comment: "see" }], note: "n" };
    expect(copyAllText("T", draft, words)).toBe(copyAllText("T", draft));
  });
});

// Element.closest for the selectors dropTarget asks, without a DOM
const at = (found: { mark?: string; target?: string; secret?: true }) =>
  ({
    closest: (selector: string) =>
      selector === SECRET_FIELD
        ? found.secret && {}
        : selector.startsWith("mark")
          ? found.mark && { dataset: { comment: found.mark } }
          : found.target && { dataset: { attachTarget: found.target } },
  }) as unknown as Element;

describe("where a drop or a paste goes", () => {
  test("a comment, its marked text, the note, or else the note", () => {
    expect(dropTarget(at({ target: "comment:c1" }))).toEqual({ comment: "c1" });
    expect(dropTarget(at({ mark: "c2" }))).toEqual({ comment: "c2" });
    expect(dropTarget(at({ target: "note" }))).toBe("note");
    expect(dropTarget(at({}))).toBe("note");
    expect(dropTarget(null)).toBe("note");
  });

  test("nowhere in a secret field, its label included, as attachments go to the agent (#85)", () => {
    expect(dropTarget(at({ secret: true }))).toBeNull();
  });
});

describe("a row", () => {
  test("sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(48213)).toBe("47.1 KB");
    expect(formatBytes(9_431_221)).toBe("9.0 MB");
    expect(formatBytes(1 << 30)).toBe("1.0 GB");
  });

  test("a pasted image's name", () => {
    const now = new Date(2026, 11, 3, 16, 12, 4);
    expect(pastedName("image/png", now)).toBe("pasted-20261203-161204.png");
    expect(pastedName("image/jpeg", now)).toBe("pasted-20261203-161204.jpg");
    expect(pastedName("image/tiff", now)).toBe("pasted-20261203-161204.bin");
  });
});
