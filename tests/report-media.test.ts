// A report's images, audio and video (docs/design/reports.md "Images (R13)", "Audio and video (R13)"): found the same
// way by the command and the window, and how the window lays them out. Where each comes from and what kind it is by
// its bytes are the command's, tested in Rust on the tables in tests/fixtures/reports/
import { describe, expect, test } from "bun:test";
import { mediaSources, reportMarkdown } from "../src/lib/report-media.ts";
import { renderReport } from "../src/lib/report-markdown.ts";
import sourcesTable from "./fixtures/reports/sources.json";

const md = reportMarkdown();

// The same table is read by the command's Rust test (src-tauri/report-core/tests/shared_tables.rs), so the command
// takes each file under the very src the window looks it up by
describe("the files of a report", () => {
  const rows: { name: string; markdown: string; srcs: string[] }[] = sourcesTable;
  for (const { name, markdown, srcs } of rows) test(name, () => expect(mediaSources(md, markdown)).toEqual(srcs));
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
