// A report's images, audio and video (docs/design/reports.md "Images (R13)", "Audio and video (R13)"): found the same
// way by the command and the window, where each comes from, what kind it is by its bytes, and how the window lays it out
import { describe, expect, test } from "bun:test";
import { classifySource, mediaSources, reportMarkdown, sniffMedia } from "../src/lib/report-media.ts";
import { renderReport } from "../src/lib/report-markdown.ts";
import sourcesTable from "./fixtures/reports/sources.json";

const md = reportMarkdown();
const bytes = (...b: number[]) => new Uint8Array(b);
const text = (s: string) => new TextEncoder().encode(s);
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};
const ftyp = (brand: string) => join(bytes(0, 0, 0, 0x18), text(`ftyp${brand}`), bytes(0, 0, 0, 0));
// The start of a WebM: EBML header with its doctype, then a TrackType (0x83, size 0x81) of the given values
const webm = (doctype: string, ...trackTypes: number[]) =>
  join(bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84), text(doctype), ...trackTypes.map((t) => bytes(0xae, 0x83, 0x81, t)));

// The same table is read by the command's Rust test (src-tauri/report-core/tests/shared_tables.rs), so the command
// takes each file under the very src the window looks it up by
describe("the files of a report", () => {
  const rows: { name: string; markdown: string; srcs: string[] }[] = sourcesTable;
  for (const { name, markdown, srcs } of rows) test(name, () => expect(mediaSources(md, markdown)).toEqual(srcs));
});

describe("where a file comes from", () => {
  const dir = "/work/reports";
  const home = "/Users/u";
  const cases: [string, string, ReturnType<typeof classifySource>][] = [
    ["relative", "img/a.png", { kind: "local", path: "/work/reports/img/a.png" }],
    ["relative upward", "../a.png", { kind: "local", path: "/work/a.png" }],
    ["absolute", "/tmp/a.png", { kind: "local", path: "/tmp/a.png" }],
    ["home", "~/Movies/a.mov", { kind: "local", path: "/Users/u/Movies/a.mov" }],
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

describe("what a file is, by its bytes", () => {
  const cases: [string, Uint8Array, string | undefined][] = [
    ["PNG", bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0), "image image/png png"],
    ["JPEG", bytes(0xff, 0xd8, 0xff, 0xe0), "image image/jpeg jpg"],
    ["GIF", text("GIF89a...."), "image image/gif gif"],
    ["WebP", text("RIFF\0\0\0\0WEBPVP8 "), "image image/webp webp"],
    ["SVG", text('<svg xmlns="http://www.w3.org/2000/svg"/>'), "image image/svg+xml svg"],
    ["SVG after a declaration, a comment and a doctype", text('﻿<?xml version="1.0"?>\n<!-- made by hand -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg>'), "image image/svg+xml svg"],
    ["MP4", ftyp("isom"), "video video/mp4 mp4"],
    ["MP4 of another brand", ftyp("mp42"), "video video/mp4 mp4"],
    ["QuickTime", ftyp("qt  "), "video video/quicktime mov"],
    ["M4A", ftyp("M4A "), "audio audio/mp4 m4a"],
    ["WebM with video", webm("webm", 1, 2), "video video/webm webm"],
    ["WebM with audio only", webm("webm", 2), "audio audio/webm weba"],
    ["WebM without tracks seen", webm("webm"), "video video/webm webm"],
    ["Matroska", webm("matroska", 1), undefined],
    ["Ogg", text("OggS\0\x02"), "audio audio/ogg ogg"],
    ["WAV", text("RIFF\0\0\0\0WAVEfmt "), "audio audio/wav wav"],
    ["FLAC", text("fLaC\0\0\0\x22"), "audio audio/flac flac"],
    ["MP3 with a tag", text("ID3\x04\0"), "audio audio/mpeg mp3"],
    ["MP3 frame", bytes(0xff, 0xfb, 0x90, 0x64), "audio audio/mpeg mp3"],
    ["ADTS AAC", bytes(0xff, 0xf1, 0x50, 0x80), "audio audio/aac aac"],
    ["AVI", text("RIFF\0\0\0\0AVI LIST"), undefined],
    ["HTML", text("<!doctype html><html><svg></svg>"), undefined],
    ["plain text", text("just some notes"), undefined],
    ["empty", bytes(), undefined],
  ];
  for (const [name, b, want] of cases)
    test(name, () => {
      const got = sniffMedia(b);
      expect(got ? `${got.kind} ${got.type} ${got.ext}` : undefined).toBe(want);
    });
});

describe("laying out images, audio and video", () => {
  const markdown = "![chart](chart.png)\n\n![gone](gone.png)\n\n![x](https://x.example/a.png)";
  const url = "tomarigi-report://localhost/20261203-1%2F1.png";
  test("a kept image is its copy, a block when alone in its paragraph", () => {
    const html = renderReport(markdown, [{ src: "chart.png", kind: "image", url }]);
    expect(html).toContain(`<img class="report-image report-image-block" src="${url}" alt="chart">`);
  });
  test("alone inside a link, still a block; with text around, in the line", () => {
    const media = [{ src: "a.png", kind: "image" as const, url }];
    expect(renderReport("[![a](a.png)](https://x.example)", media)).toContain('class="report-image report-image-block"');
    expect(renderReport("Here: ![a](a.png) inline.", media)).toContain('<img class="report-image" src=');
  });
  test("Windows' form of the scheme and the mock's blob are copies too", () => {
    for (const u of ["http://tomarigi-report.localhost/a%2F1.png", "blob:http://x/1"])
      expect(renderReport("![c](chart.png)", [{ src: "chart.png", kind: "image", url: u }])).toContain(`src="${u}"`);
  });
  test("a video and an audio file are players that don't play by themselves", () => {
    const html = renderReport("![rec](rec.mov)\n\n![voice](voice.wav)", [
      { src: "rec.mov", kind: "video", url: "tomarigi-report://localhost/a%2F1.mov" },
      { src: "voice.wav", kind: "audio", url: "tomarigi-report://localhost/a%2F2.wav" },
    ]);
    expect(html).toContain('<video class="report-video" src="tomarigi-report://localhost/a%2F1.mov" controls preload="metadata" playsinline aria-label="rec">');
    expect(html).toContain('<audio class="report-audio" src="tomarigi-report://localhost/a%2F2.wav" controls preload="metadata" aria-label="voice">');
    expect(html).not.toContain("autoplay");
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
  test("never a src other than a copy", () => {
    for (const media of [undefined, [], [{ src: "https://x.example/a.png", kind: "image" as const, url: "https://x.example/a.png" }]]) {
      const html = renderReport(markdown, media);
      expect(html).not.toContain('x.example/a.png"');
      expect(html.match(/<(img|video|audio) [^>]*src="(?!tomarigi-report:|http:\/\/tomarigi-report\.localhost\/|blob:)/)).toBeNull();
    }
  });
});
