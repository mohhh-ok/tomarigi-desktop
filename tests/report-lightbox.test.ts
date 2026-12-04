// An image or a video of the report shown enlarged over the window (docs/design/reports.md "Enlarging a media (R18)"):
// what has the enlarge button, how large the view shows a media, where it scrolls at its own size, and the arrows
import { describe, expect, test } from "bun:test";
import { canZoom, fitSize, stepIndex, zoomScroll } from "../src/lib/report-lightbox.ts";
import { notShownHtml, renderReport } from "../src/lib/report-markdown.ts";

const url = (f: string) => `tomarigi-report://localhost/r%2F${f}`;
const ENLARGE = /class="report-media-enlarge"/g;

describe("the enlarge button", () => {
  test("every image and video shown in place has one, a linked image and one in a line included", () => {
    const html = renderReport(
      "![chart](a.png)\n\nText ![dot](b.png) here.\n\n[![linked](c.png)](https://x.test)\n\n![rec](d.mov)\n\n![voice](e.wav)",
      [
        { src: "a.png", kind: "image", url: url("1.png"), file: "1.png" },
        { src: "b.png", kind: "image", url: url("2.png"), file: "2.png" },
        { src: "c.png", kind: "image", url: url("3.png"), file: "3.png" },
        { src: "d.mov", kind: "video", url: url("4.mov"), file: "4.mov" },
        { src: "e.wav", kind: "audio", url: url("5.wav"), file: "5.wav" },
      ],
    );
    expect(html.match(ENLARGE)).toHaveLength(4);
    expect(html.match(/ data-zoom>/g)).toHaveLength(4);
    // Beside the tab, not inside it: the tab is a drag handle
    expect(html).toContain('<span class="report-media report-media-block" data-media="1.png" data-media-kind="image" data-alt="chart" data-zoom><span class="report-media-handle"');
    expect(html).toMatch(/data-name="chart"><\/span><\/span><button type="button" class="report-media-enlarge"/);
    expect(html).toContain('<a href="https://x.test"><span class="report-media report-media-block" data-media="3.png" data-media-kind="image" data-alt="linked" data-zoom>');
    // Audio has nothing to enlarge
    expect(html).toMatch(/data-media="5.wav" data-media-kind="audio" data-alt="voice"><span class="report-media-handle"/);
  });

  test("one with no file the app named has a wrapper and the button, and nothing to drag", () => {
    const html = renderReport("![chart](a.png)", [{ src: "a.png", kind: "image", url: url("1.png") }]);
    expect(html).toMatch(/^<p data-lines="1 1"><span class="report-media report-media-block" data-zoom><button type="button" class="report-media-enlarge"/);
    expect(html).not.toContain("data-media");
  });

  test("what isn't shown in place has none", () => {
    const failed = renderReport("![gone](gone.png)\n\n![far](https://x.test/a.png)", [
      { src: "gone.png", failed: "missing" },
      { src: "https://x.test/a.png", waiting: "x.test" },
    ]);
    expect(failed).not.toMatch(ENLARGE);
    expect(failed).not.toContain("data-zoom");
    expect(notShownHtml("demo", "unplayable", undefined, { file: "3.mov", kind: "video" })).not.toMatch(ENLARGE);
    expect(renderReport("![plain](a.png)")).not.toMatch(ENLARGE);
  });
});

describe("the view's size", () => {
  test("a larger media shrinks to fit keeping its proportions", () => {
    expect(fitSize({ w: 2400, h: 1600 }, { w: 900, h: 600 })).toEqual({ w: 900, h: 600 });
    expect(fitSize({ w: 2400, h: 1600 }, { w: 900, h: 300 })).toEqual({ w: 450, h: 300 });
  });
  test("a smaller one grows to fill the area, at most 4 times its own size", () => {
    expect(fitSize({ w: 480, h: 200 }, { w: 960, h: 600 })).toEqual({ w: 960, h: 400 });
    expect(fitSize({ w: 16, h: 16 }, { w: 900, h: 600 })).toEqual({ w: 64, h: 64 });
  });
  test("nothing known yet, nothing shown", () => {
    expect(fitSize({ w: 0, h: 0 }, { w: 900, h: 600 })).toEqual({ w: 0, h: 0 });
    expect(fitSize({ w: 100, h: 100 }, { w: 0, h: 0 })).toEqual({ w: 0, h: 0 });
  });
  test("only an image shown smaller than its own size can be shown at its own size", () => {
    expect(canZoom({ w: 2400, h: 1600 }, { w: 900, h: 600 })).toBe(true);
    expect(canZoom({ w: 480, h: 200 }, { w: 960, h: 400 })).toBe(false);
    expect(canZoom({ w: 480, h: 200 }, { w: 480, h: 200 })).toBe(false);
    expect(canZoom({ w: 480, h: 200 }, { w: 0, h: 0 })).toBe(false);
  });
});

describe("own size", () => {
  const fitted = { w: 900, h: 600 };
  const natural = { w: 2400, h: 1600 };
  const area = { w: 960, h: 640 };
  test("the point clicked comes to the middle", () => {
    expect(zoomScroll({ x: 450, y: 300 }, fitted, natural, area)).toEqual({ left: 720, top: 480 });
  });
  test("at a corner, as far as the area goes", () => {
    expect(zoomScroll({ x: 0, y: 0 }, fitted, natural, area)).toEqual({ left: 0, top: 0 });
    expect(zoomScroll({ x: 900, y: 600 }, fitted, natural, area)).toEqual({ left: 1440, top: 960 });
  });
  test("an area larger than the image on a side doesn't scroll on it", () => {
    expect(zoomScroll({ x: 450, y: 300 }, fitted, { w: 2400, h: 500 }, area)).toEqual({ left: 720, top: 0 });
  });
});

test("the arrows stop at the first and the last", () => {
  expect(stepIndex(0, -1, 3)).toBe(0);
  expect(stepIndex(0, 1, 3)).toBe(1);
  expect(stepIndex(2, 1, 3)).toBe(2);
});
