// Taking a report's images when it is sent (docs/design/reports.md "Images (R13)"): every case of a local file, a
// download and a data URL, against a fake server on 127.0.0.1 started here (never the network)
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeImages } from "../skills/tomarigi-report/take-images.ts";
import { IMAGE_LIMITS, type ImageEntry } from "../src/lib/report-images.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';
const OVER = IMAGE_LIMITS.imageBytes + 1;
// Short for the test; the command uses IMAGE_LIMITS.downloadMs (15 s)
const LIMITS = { ...IMAGE_LIMITS, downloadMs: 500 };

let work: string;
let home: string;
let server: ReturnType<typeof Bun.serve>;
let base: string;

function bigPng(size: number): Uint8Array {
  const b = new Uint8Array(size);
  b.set(PNG);
  return b;
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "report-images-"));
  home = join(work, "home");
  mkdirSync(join(work, "img"));
  mkdirSync(join(home, "Pictures"), { recursive: true });
  writeFileSync(join(work, "img", "a.png"), PNG);
  writeFileSync(join(work, "b.svg"), SVG);
  writeFileSync(join(home, "Pictures", "c.png"), PNG);
  writeFileSync(join(work, "notes.txt"), "not an image");
  // Sparse files: the sizes are reached without writing them
  writeFileSync(join(work, "over.png"), PNG);
  truncateSync(join(work, "over.png"), OVER);
  for (let i = 1; i <= 6; i++) {
    writeFileSync(join(work, `nine-${i}.png`), PNG);
    truncateSync(join(work, `nine-${i}.png`), 9 * 1024 * 1024);
  }
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/ok.png") return new Response(PNG);
      if (path === "/ok.svg") return new Response(SVG, { headers: { "content-type": "text/plain" } });
      if (path === "/moved.png") return Response.redirect(`${base}/ok.png`, 302);
      if (path === "/text.png") return new Response("<html>not found</html>", { headers: { "content-type": "image/png" } });
      if (path === "/slow.png") {
        await Bun.sleep(2_000);
        return new Response(PNG);
      }
      if (path === "/slow-body.png")
        return new Response(
          new ReadableStream({
            async start(c) {
              c.enqueue(PNG);
              await Bun.sleep(2_000);
              c.close();
            },
          }),
        );
      if (path === "/big-length.png") return new Response(bigPng(OVER));
      if (path === "/big-stream.png")
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(PNG);
              for (let sent = PNG.length; sent < OVER; sent += 1024 * 1024) c.enqueue(new Uint8Array(1024 * 1024));
              c.close();
            },
          }),
        );
      return new Response("no", { status: 404 });
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server.stop(true);
  rmSync(work, { recursive: true, force: true });
});

const take = (markdown: string) => takeImages(markdown, work, home, LIMITS);
const only = async (src: string): Promise<ImageEntry> => (await take(`![x](${src})`)).entries[0];

describe("taking one image", () => {
  const cases: [string, () => string, Partial<{ type: string; failed: string }>][] = [
    ["a local relative PNG", () => "img/a.png", { type: "image/png" }],
    ["a local SVG", () => "b.svg", { type: "image/svg+xml" }],
    ["absolute", () => join(work, "img", "a.png"), { type: "image/png" }],
    ["home", () => "~/Pictures/c.png", { type: "image/png" }],
    ["file://", () => `file://${join(work, "img", "a.png")}`, { type: "image/png" }],
    ["missing", () => "nope.png", { failed: "missing" }],
    ["a folder", () => "img", { failed: "missing" }],
    ["not an image", () => "notes.txt", { failed: "not-image" }],
    ["over 10 MB", () => "over.png", { failed: "too-large" }],
    ["a download", () => `${base}/ok.png`, { type: "image/png" }],
    ["an SVG served as text", () => `${base}/ok.svg`, { type: "image/svg+xml" }],
    ["a redirect", () => `${base}/moved.png`, { type: "image/png" }],
    ["a 404", () => `${base}/missing.png`, { failed: "download-failed" }],
    ["nothing listening", () => "http://127.0.0.1:9/a.png", { failed: "download-failed" }],
    ["a body that isn't an image", () => `${base}/text.png`, { failed: "not-image" }],
    ["a server too slow to answer", () => `${base}/slow.png`, { failed: "timeout" }],
    ["a body too slow to end", () => `${base}/slow-body.png`, { failed: "timeout" }],
    ["over 10 MB by Content-Length", () => `${base}/big-length.png`, { failed: "too-large" }],
    ["over 10 MB without Content-Length", () => `${base}/big-stream.png`, { failed: "too-large" }],
    ["a data URL", () => `data:image/svg+xml;base64,${Buffer.from(SVG).toString("base64")}`, { type: "image/svg+xml" }],
    ["ftp", () => "ftp://127.0.0.1/a.png", { failed: "unsupported" }],
  ];
  for (const [name, src, want] of cases) {
    test(name, async () => expect(await only(src())).toMatchObject(want));
  }
});

describe("taking all of a report's images", () => {
  test("files are numbered in report order, each image once", async () => {
    const got = await take("![a](img/a.png) ![b](b.svg) ![m](nope.png) ![a again](img/a.png)");
    expect(got.entries).toEqual([
      { src: "img/a.png", file: "1.png", type: "image/png", bytes: PNG.length },
      { src: "b.svg", file: "2.svg", type: "image/svg+xml", bytes: SVG.length },
      { src: "nope.png", failed: "missing" },
    ]);
    expect(got.files.map((f) => f.name)).toEqual(["1.png", "2.svg"]);
  });

  test("past 50 MB in all: the image that would pass it, in report order", async () => {
    const markdown = [1, 2, 3, 4, 5, 6].map((i) => `![n${i}](nine-${i}.png)`).join("\n\n") + "\n\n![small](img/a.png)";
    const got = await take(markdown);
    expect(got.entries.map((e) => ("failed" in e ? e.failed : "kept"))).toEqual(["kept", "kept", "kept", "kept", "kept", "total", "kept"]);
  });

  test("the downloads are counted for the message", async () => {
    let said = 0;
    await takeImages(`![a](${base}/ok.png) ![b](img/a.png) ![c](${base}/missing.png)`, work, home, LIMITS, (n) => (said = n));
    expect(said).toBe(2);
  });
});
