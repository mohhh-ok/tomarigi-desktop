// Dragging a media of the report onto a comment or the note (docs/design/reports.md "Dragging the report's media
// (R15)"): what can be dragged and from where, when a press becomes a drag, where it goes, how the page scrolls at the
// edges, and that the agent gets where it came from. The naming and the copy are the app's, tested in Rust
import { describe, expect, test } from "bun:test";
import { edgeScroll, hasDraggableMedia, mediaDropTarget, mediaFile, startsDrag } from "../src/lib/report-media-drag.ts";
import { notShownHtml, renderReport } from "../src/lib/report-markdown.ts";
import { sentResult } from "../src/lib/reports.ts";
import { PART } from "../src/lib/report-part.ts";

// Element.closest for the selectors asked, without a DOM: each selector found or not, with its dataset
const el = (found: Record<string, Record<string, string> | undefined>) => {
  const node = {
    closest: (selector: string) => {
      const ds = found[selector];
      return ds ? { dataset: ds, closest: node.closest } : null;
    },
  };
  return node as unknown as Element;
};

describe("what can be dragged, and from where", () => {
  test("only from a handle whose media the report has a copy of", () => {
    const image = el({ "[data-media-drag]": {}, "[data-media]": { media: "1.png", mediaKind: "image", alt: "chart" } });
    expect(mediaFile(image)).toEqual({ file: "1.png", alt: "chart", kind: "image" });
    const tab = el({ "[data-media-drag]": {}, "[data-media]": { media: "2.wav", mediaKind: "audio", alt: "" } });
    expect(mediaFile(tab)).toEqual({ file: "2.wav", alt: "", kind: "audio" });
    // Pressed on a player itself, or on text: no handle
    expect(mediaFile(el({ "[data-media]": { media: "3.mov", mediaKind: "video" } }))).toBeUndefined();
    expect(mediaFile(el({}))).toBeUndefined();
    expect(mediaFile(null)).toBeUndefined();
  });

  test("a copy shown is draggable; a failed or waiting one has nothing to drag", () => {
    const url = "tomarigi-report://localhost/a%2F1.png";
    const html = renderReport("![chart](chart.png)\n\n![gone](gone.png)\n\n![far](https://x.test/a.png)", [
      { src: "chart.png", kind: "image", url, file: "1.png" },
      { src: "gone.png", failed: "missing" },
      { src: "https://x.test/a.png", waiting: "x.test" },
    ]);
    expect(html).toContain('data-media="1.png" data-media-kind="image" data-alt="chart" data-media-drag draggable="false"');
    expect(html.match(/data-media=/g)).toHaveLength(1);
  });

  test("a player is dragged by a tab named as it will be attached; the player itself isn't a handle", () => {
    const html = renderReport("![rec](rec.mov)\n\n![](voice.wav)", [
      { src: "rec.mov", kind: "video", url: "tomarigi-report://localhost/a%2F1.mov", file: "1.mov", name: "rec.mov" },
      { src: "voice.wav", kind: "audio", url: "tomarigi-report://localhost/a%2F2.wav", file: "2.wav" },
    ]);
    expect(html).toContain('<span class="report-player" data-media="1.mov" data-media-kind="video" data-alt="rec"><span class="report-media-handle" data-media-drag');
    expect(html).toContain('<span class="report-media-handle-name">rec.mov</span>');
    // No name from the app and no alt: the kind stands for it
    expect(html).toContain('<span class="report-media-handle-name">audio</span>');
    expect(html).not.toMatch(/<(video|audio)[^>]*data-media-drag/);
  });

  test("a copy the window can't show keeps a grip before its alt text, which stays text", () => {
    const html = notShownHtml("demo", "unplayable", undefined, { file: "3.mov", kind: "video" });
    expect(html).toMatch(/^<span class="report-media-alt" data-media="3.mov" data-media-kind="video" data-alt="demo"><span class="report-media-grip" data-media-drag/);
    expect(html).toContain('<span class="report-image-alt">');
    expect(notShownHtml("demo", "missing")).not.toContain("data-media");
  });

  test("names and alt text are escaped into the attributes", () => {
    const html = renderReport('![a"<b](x.png)', [{ src: "x.png", kind: "image", url: "blob:x", file: '1.png"' }]);
    expect(html).toContain('data-media="1.png&quot;"');
    expect(html).toContain('data-alt="a&quot;&lt;b"');
  });
});

describe("the how-to line", () => {
  test("says media can be dragged only when the report has one with a copy", () => {
    expect(hasDraggableMedia(undefined)).toBe(false);
    expect(hasDraggableMedia([])).toBe(false);
    expect(hasDraggableMedia([{ src: "a.png", failed: "missing" }, { src: "https://x.test/b.png", waiting: "x.test" }])).toBe(false);
    // A copy from a command before R15 has no file name to drag it by
    expect(hasDraggableMedia([{ src: "a.png", kind: "image", url: "blob:x" }])).toBe(false);
    expect(hasDraggableMedia([{ src: "a.png", failed: "missing" }, { src: "v.wav", kind: "audio", url: "blob:y", file: "2.wav" }])).toBe(true);
  });
});

describe("a press, a drag, and where it lands", () => {
  test("a press becomes a drag from 4 px", () => {
    expect(startsDrag(0, 0)).toBe(false);
    expect(startsDrag(3, 0)).toBe(false);
    expect(startsDrag(2, 2)).toBe(false);
    expect(startsDrag(0, -4)).toBe(true);
    expect(startsDrag(3, 3)).toBe(true);
  });

  test("a comment, its mark, the box by a selection, or the note; anywhere else nothing", () => {
    expect(mediaDropTarget(el({ "[data-attach-target]": { attachTarget: "comment:c1" } }))).toEqual({ comment: "c1" });
    expect(mediaDropTarget(el({ "mark.report-mark[data-comment]": { comment: "c2" } }))).toEqual({ comment: "c2" });
    expect(mediaDropTarget(el({ "[data-attach-target]": { attachTarget: "comment:box-1" } }))).toEqual({ comment: "box-1" });
    expect(mediaDropTarget(el({ "[data-attach-target]": { attachTarget: "note" } }))).toBe("note");
    // An empty part of the window, outside it
    expect(mediaDropTarget(el({}))).toBeUndefined();
    expect(mediaDropTarget(null)).toBeUndefined();
  });

  test("on the report's text with no comment, the part under the pointer, for a new comment", () => {
    const inReport = el({ [PART]: {}, ".report-markdown": {} });
    const got = mediaDropTarget(inReport);
    expect(got && typeof got === "object" && "part" in got).toBe(true);
    // A mark in the part, or the box by a selection over it, is nearer than the part
    expect(mediaDropTarget(el({ [PART]: {}, ".report-markdown": {}, "mark.report-mark[data-comment]": { comment: "c3" } }))).toEqual({
      comment: "c3",
    });
    expect(mediaDropTarget(el({ [PART]: {}, ".report-markdown": {}, "[data-attach-target]": { attachTarget: "comment:box-2" } }))).toEqual({
      comment: "box-2",
    });
    // A paragraph outside the report (the side list's text), and the report's margins between parts: nothing
    expect(mediaDropTarget(el({ [PART]: {} }))).toBeUndefined();
    expect(mediaDropTarget(el({ ".report-markdown": {} }))).toBeUndefined();
  });

  test("the parts are what a click selects a word, a line or a cell in", () => {
    for (const tag of ["td", "th", "li", "p", "h1", "h6", "pre", "blockquote"]) expect(PART.split(", ")).toContain(tag);
    for (const tag of ["ul", "ol", "table", "tr", "hr", "article", "code"]) expect(PART.split(", ")).not.toContain(tag);
  });

  test("the page scrolls only near an edge, faster nearer it, the fastest at and past it", () => {
    const [top, bottom] = [100, 700];
    expect(edgeScroll(400, top, bottom)).toBe(0);
    expect(edgeScroll(top + 48, top, bottom)).toBe(0);
    expect(edgeScroll(bottom - 48, top, bottom)).toBe(0);
    expect(edgeScroll(top + 24, top, bottom)).toBe(-12);
    expect(edgeScroll(bottom - 24, top, bottom)).toBe(12);
    expect(edgeScroll(top, top, bottom)).toBe(-24);
    expect(edgeScroll(bottom, top, bottom)).toBe(24);
    expect(edgeScroll(top - 50, top, bottom)).toBe(-24);
    expect(edgeScroll(bottom + 300, top, bottom)).toBe(24);
  });
});

describe("what the agent gets", () => {
  test("where a dragged media came from goes with its attachment", () => {
    const shot = { id: "scan.png", name: "scan.png", bytes: 4, type: "image/png", reportMedia: { src: "shots/scan.png" } };
    const embedded = { id: "chart.png", name: "chart.png", bytes: 9, type: "image/png", reportMedia: { embedded: true as const } };
    const plain = { id: "log.txt", name: "log.txt", bytes: 3, type: "text/plain" };
    const comment = { id: "c1", quote: "q", comment: "", order: 1, attachments: [shot, plain] };
    const result = sentResult("T", "r.md", { comments: [comment], note: "", noteAttachments: [embedded] });
    expect(result.comments[0].attachments).toEqual([
      { id: "scan.png", name: "scan.png", bytes: 4, type: "image/png", reportMedia: { src: "shots/scan.png" } },
      { id: "log.txt", name: "log.txt", bytes: 3, type: "text/plain" },
    ]);
    expect(result.noteAttachments).toEqual([{ id: "chart.png", name: "chart.png", bytes: 9, type: "image/png", reportMedia: { embedded: true } }]);
  });
});
