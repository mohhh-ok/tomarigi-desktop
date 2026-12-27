// A report's images, audio and video (docs/design/reports.md "Images (R13)", "Audio and video (R13)"): found the same
// way by the command and the window, and how the window lays them out. Where each comes from and what kind it is by
// its bytes are the command's, tested in Rust on the tables in tests/fixtures/reports/
import { describe, expect, test } from "bun:test";
import { isKanaPathUrl, mediaSources, reportMarkdown, urlTail } from "../src/lib/report-media.ts";
import { mediaWhyKey, renderReport } from "../src/lib/report-markdown.ts";
import ja from "../public/_locales/ja/messages.json";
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
  test("a large image fails with the one limit for every kind, and an old report's image reasons still have words", () => {
    const message = (key: string) => (ja as Record<string, { message: string }>)[key]?.message ?? "";
    for (const failed of ["too-large-media", "total", "timeout-media", "too-large-image", "total-images", "timeout-image"] as const) {
      expect(renderReport(markdown, [{ src: "gone.png", failed }])).toContain('class="report-image-note"');
      expect(message(mediaWhyKey(failed))).not.toBe("");
      expect(message(mediaWhyKey(failed).replace("reportMediaWhy", "reportRemoteWhy"))).not.toBe("");
    }
    expect(message(mediaWhyKey("too-large-media"))).toContain("200 MB");
    expect(message(mediaWhyKey("timeout-media"))).toContain("120");
    expect(message(mediaWhyKey("total"))).toContain("500 MB");
    expect(message(mediaWhyKey("too-large-image"))).toContain("10 MB");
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

describe("plain URLs are links (R13, issue #46)", () => {
  const links = (markdown: string) => [...md.render(markdown).matchAll(/<a href="([^"]*)">(.*?)<\/a>/g)].map((m) => [m[1], m[2]]);
  const mail = ["mailto:a", "b.example"].join(String.fromCharCode(64));
  const self = (url: string) => [url, url];

  test.each([
    ["https", "see https://example.com/a?b=1 here", [self("https://example.com/a?b=1")]],
    ["http", "http://localhost:5173/x", [self("http://localhost:5173/x")]],
    ["an IPv6 host keeps its brackets", "https://[::1]:8080/a", [self("https://[::1]:8080/a")]],
    ["mailto written out", `write to ${mail}`, [self(mail)]],
    ["Japanese right after it", "https://example.comを開く", [self("https://example.com")]],
    ["a Japanese full stop and more", "見る: https://example.com/a?b=1。次", [self("https://example.com/a?b=1")]],
    ["two URLs with 、 between", "https://a.example/x、https://b.example/y", [self("https://a.example/x"), self("https://b.example/y")]],
    ["in Japanese brackets", "「https://example.com」（https://example.org）", [self("https://example.com"), self("https://example.org")]],
    ["in parentheses, and a path with its own", "(https://a.example/x) https://en.wikipedia.org/wiki/A_(b)", [self("https://a.example/x"), self("https://en.wikipedia.org/wiki/A_(b)")]],
    ["a full stop at the end", "Go to https://example.com.", [self("https://example.com")]],
    ["a kanji path is kept, shown decoded", "https://ja.wikipedia.org/wiki/日本 です", [["https://ja.wikipedia.org/wiki/%E6%97%A5%E6%9C%AC", "https://ja.wikipedia.org/wiki/日本"]]],
    ["inline code that is one URL", "`https://example.com/x`", [["https://example.com/x", "<code>https://example.com/x</code>"]]],
    ["a link written as a link stays one", "[x](https://a.example) https://b.example", [["https://a.example", "x"], self("https://b.example")]],
  ])("%s", (_, markdown, want) => {
    expect(links(markdown)).toEqual(want);
  });

  test.each([
    ["file names", "README.md and report-app.ts"],
    ["no scheme", "www.example.com"],
    ["a bare address", mail.slice("mailto:".length)],
    ["ftp and protocol-relative", "ftp://x.example //x.example"],
    ["a scheme with nothing after it", "http:// x"],
    ["a Unicode host", "https://日本.jp"],
    ["inline code with more than the URL", "`curl https://example.com/x` and `https://example.com/x を開く`"],
    ["a code block", "```\nhttps://example.com/x\n```"],
    ["an indented code block", "    https://example.com/x"],
  ])("not a link: %s", (_, markdown) => {
    expect(links(markdown)).toEqual([]);
  });

  const kana = "https://example.com/posts/55と56の比較/";
  const kanaLink = [`https://example.com/posts/${encodeURIComponent("55と56の比較")}/`, kana];
  const cut = self("https://example.com/posts/55");
  test.each([
    ["a line of its own", kana, [kanaLink]],
    ["a line among others", `前の行\n${kana}  \n次の行`, [kanaLink]],
    ["a list item", `- ${kana}\n- 次`, [kanaLink]],
    ["a table cell", `| a | b |\n|---|---|\n| ${kana} | x |`, [kanaLink]],
    ["with a fragment", `${kana}#a`, [[`${kanaLink[0]}#a`, `${kana}#a`]]],
    ["々 in the path", "https://example.com/人々の話/", [[`https://example.com/${encodeURIComponent("人々の話")}/`, "https://example.com/人々の話/"]]],
    ["a full stop after a query, cut as before", `${kana}?a=1.`, [cut]],
    ["a bracket after a fragment, cut as before", `${kana}#a)`, [cut]],
    ["inline code", `\`${kana}\``, [[kanaLink[0], `<code>${kana}</code>`]]],
    ["a link's own text", `[${kana}](https://a.example)`, [["https://a.example", kana]]],
    ["after other words, cut as before", `見る ${kana}`, [cut]],
    ["before other words, cut as before", `${kana} を見る`, [cut]],
    ["words right after a path, cut as before", "https://example.com/aを開く", [self("https://example.com/a")]],
    ["words right after a host, cut as before", "https://example.comのa/", [self("https://example.com")]],
    ["two URLs in one line, cut as before", "https://a.example/xとhttps://b.example/y/", [self("https://a.example/x"), self("https://b.example/y/")]],
  ])("hiragana in the path: %s", (_, markdown, want) => {
    expect(links(markdown)).toEqual(want);
  });

  test("a long line that is almost such a URL is told quickly", () => {
    const start = performance.now();
    for (const tail of ["あ/", "あ", "/", ":http"]) {
      const line = `https://example.com/${tail.repeat(50_000)}`;
      expect(isKanaPathUrl(`${line}、`)).toBe(false);
      md.render(`${line}、`);
    }
    expect(performance.now() - start).toBeLessThan(2000);
  });

  test("the window lays a plain URL out as a link too", () => {
    expect(renderReport("見る https://example.com/a")).toContain('<a href="https://example.com/a">https://example.com/a</a>');
  });

  test("an image's source is the same with a plain URL beside it", () => {
    expect(mediaSources(md, "![a](https://x.example/a.png) https://x.example/page")).toEqual(["https://x.example/a.png"]);
  });
});

describe("urlTail", () => {
  test.each([
    ["//example.com", 13],
    ["//example.com/aを", 15],
    ["//example.com).", 13],
    ["//", 0],
    ["example.com", 0],
  ])("%s", (text, want) => expect(urlTail(text, 0)).toBe(want));
});
