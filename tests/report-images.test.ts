// A report's images (docs/design/reports.md "Images (R13)"): found the same way by the command and the window, where each
// comes from, what kind it is by its bytes, and how the window lays it out
import { describe, expect, test } from "bun:test";
import { classifySource, imageSources, reportMarkdown, sniffImage } from "../src/lib/report-images.ts";
import { renderReport } from "../src/lib/report-markdown.ts";

const md = reportMarkdown();
const bytes = (...b: number[]) => new Uint8Array(b);
const text = (s: string) => new TextEncoder().encode(s);

describe("the images of a report", () => {
  const cases: [string, string, string[]][] = [
    ["inline", "![a](a.png)", ["a.png"]],
    ["with a title", '![a](a.png "A title")', ["a.png"]],
    ["by reference", "![a][r]\n\n[r]: ref.png", ["ref.png"]],
    ["the same twice", "![a](a.png) ![b](a.png)", ["a.png"]],
    ["file://", "![a](file:///tmp/a.png)", ["file:///tmp/a.png"]],
    ["inside a link", "[![a](a.png)](https://x.example)", ["a.png"]],
    ["in a table cell", "| x |\n| - |\n| ![a](c.png) |", ["c.png"]],
    ["a space, as markdown-it gives it", "![a](<my chart.png>)", ["my%20chart.png"]],
    ["an SVG data URL", "![a](data:image/svg+xml;base64,PHN2Zz4=)", ["data:image/svg+xml;base64,PHN2Zz4="]],
    ["javascript: is not an image", "![a](javascript:alert(1))", []],
    ["in report order", "![b](b.png)\n\n![a](a.png)", ["b.png", "a.png"]],
  ];
  for (const [name, markdown, want] of cases) test(name, () => expect(imageSources(md, markdown)).toEqual(want));
});

describe("where an image comes from", () => {
  const dir = "/work/reports";
  const home = "/Users/u";
  const cases: [string, string, ReturnType<typeof classifySource>][] = [
    ["relative", "img/a.png", { kind: "local", path: "/work/reports/img/a.png" }],
    ["relative upward", "../a.png", { kind: "local", path: "/work/a.png" }],
    ["absolute", "/tmp/a.png", { kind: "local", path: "/tmp/a.png" }],
    ["home", "~/Pictures/a.png", { kind: "local", path: "/Users/u/Pictures/a.png" }],
    ["file://", "file:///tmp/a%20b.png", { kind: "local", path: "/tmp/a b.png" }],
    ["percent-escapes", "my%20chart.png", { kind: "local", path: "/work/reports/my chart.png" }],
    ["a query is dropped from a path", "a.png?v=2", { kind: "local", path: "/work/reports/a.png" }],
    ["https", "https://x.example/a.png", { kind: "remote", url: "https://x.example/a.png" }],
    ["http", "http://localhost:5173/a.png", { kind: "remote", url: "http://localhost:5173/a.png" }],
    ["data, base64", "data:image/png;base64,iVBO", { kind: "data", mime: "image/png", base64: true, payload: "iVBO" }],
    ["ftp", "ftp://x.example/a.png", { kind: "unsupported" }],
    ["file: without a path", "file:a.png", { kind: "unsupported" }],
  ];
  for (const [name, src, want] of cases) test(name, () => expect(classifySource(src, dir, home)).toEqual(want));
});

describe("what kind of image, by its bytes", () => {
  const cases: [string, Uint8Array, ReturnType<typeof sniffImage>][] = [
    ["PNG", bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0), "png"],
    ["JPEG", bytes(0xff, 0xd8, 0xff, 0xe0), "jpeg"],
    ["GIF", text("GIF89a...."), "gif"],
    ["WebP", text("RIFF\0\0\0\0WEBPVP8 "), "webp"],
    ["SVG", text('<svg xmlns="http://www.w3.org/2000/svg"/>'), "svg"],
    ["SVG after a declaration, a comment and a doctype", text('﻿<?xml version="1.0"?>\n<!-- made by hand -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg>'), "svg"],
    ["HTML", text("<!doctype html><html><svg></svg>"), undefined],
    ["plain text", text("just some notes"), undefined],
    ["a RIFF that isn't WebP", text("RIFF\0\0\0\0WAVEfmt "), undefined],
    ["empty", bytes(), undefined],
  ];
  for (const [name, b, want] of cases) test(name, () => expect(sniffImage(b)).toBe(want));
});

describe("laying out images", () => {
  const markdown = "![chart](chart.png)\n\n![gone](gone.png)\n\n![x](https://x.example/a.png)";
  test("a kept image is its blob, a block when alone in its paragraph", () => {
    const html = renderReport(markdown, [{ src: "chart.png", url: "blob:http://x/1" }]);
    expect(html).toContain('<img class="report-image report-image-block" src="blob:http://x/1" alt="chart">');
  });
  test("alone inside a link, still a block; with text around, in the line", () => {
    const images = [{ src: "a.png", url: "blob:http://x/1" }];
    expect(renderReport("[![a](a.png)](https://x.example)", images)).toContain('class="report-image report-image-block"');
    expect(renderReport("Here: ![a](a.png) inline.", images)).toContain('<img class="report-image" src=');
  });
  test("a failed one is its alt text and why", () => {
    const html = renderReport(markdown, [{ src: "gone.png", failed: "missing" }]);
    expect(html).toContain('class="report-image-alt"');
    expect(html).toContain('class="report-image-note"');
  });
  test("with no list (an older command), the alt text alone", () => {
    const html = renderReport(markdown);
    expect(html).not.toContain("report-image-note");
    expect(html).toContain('class="report-image-alt"');
  });
  test("never an <img> with any other src", () => {
    for (const images of [undefined, [], [{ src: "https://x.example/a.png", url: "https://x.example/a.png" }]]) {
      const html = renderReport(markdown, images);
      expect(html).not.toContain("x.example/a.png\"");
      expect(html.match(/<img [^>]*src="(?!blob:)/)).toBeNull();
    }
  });
});
