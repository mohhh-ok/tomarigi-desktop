// Taking a report's images, audio and video when it is sent (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"): every case of a local file, a download and a data URL, against a fake server on 127.0.0.1 started here (never
// the network). Limits that would take long or much disk to reach are passed smaller, as takeMedia takes them
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeMedia } from "../skills/tomarigi-report/take-media.ts";
import { MEDIA_LIMITS, type MediaEntry } from "../src/lib/report-media.ts";

const MB = 1024 * 1024;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';
const MP4 = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypisom"), 0, 0, 0, 0]);
const WAV = new Uint8Array([...new TextEncoder().encode("RIFF"), 0, 0, 0, 0, ...new TextEncoder().encode("WAVEfmt "), 0, 0, 0, 0]);
// Short times for the test; the command uses MEDIA_LIMITS (15 s for an image, 120 s otherwise)
const LIMITS = { ...MEDIA_LIMITS, imageDownloadMs: 300, mediaDownloadMs: 1_500 };

let work: string;
let home: string;
let folder: string;
let server: ReturnType<typeof Bun.serve>;
let base: string;

function sized(head: Uint8Array, size: number): Uint8Array {
  const b = new Uint8Array(size);
  b.set(head);
  return b;
}
// Sparse files: the sizes are reached without writing them
function sparse(name: string, head: Uint8Array, size: number) {
  writeFileSync(join(work, name), head);
  truncateSync(join(work, name), size);
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "report-media-"));
  home = join(work, "home");
  mkdirSync(join(work, "img"));
  mkdirSync(join(home, "Pictures"), { recursive: true });
  writeFileSync(join(work, "img", "a.png"), PNG);
  writeFileSync(join(work, "b.svg"), SVG);
  writeFileSync(join(work, "voice.wav"), WAV);
  writeFileSync(join(home, "Pictures", "c.png"), PNG);
  writeFileSync(join(work, "notes.txt"), "not an image");
  sparse("over.png", PNG, MEDIA_LIMITS.imageBytes + 1);
  sparse("fifteen.mp4", MP4, 15 * MB);
  sparse("over.mp4", MP4, MEDIA_LIMITS.mediaBytes + 1);
  for (let i = 1; i <= 6; i++) sparse(`nine-${i}.png`, PNG, 9 * MB);
  for (let i = 1; i <= 3; i++) sparse(`twelve-${i}.mp4`, MP4, 12 * MB);
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const stream = (first: Uint8Array, rest: number, waitMs = 0) =>
        new Response(
          new ReadableStream({
            async start(c) {
              c.enqueue(first);
              if (waitMs) await Bun.sleep(waitMs);
              for (let sent = 0; sent < rest; sent += MB) c.enqueue(new Uint8Array(Math.min(MB, rest - sent)));
              c.close();
            },
          }),
        );
      if (path === "/ok.png") return new Response(PNG);
      if (path === "/ok.svg") return new Response(SVG, { headers: { "content-type": "text/plain" } });
      if (path === "/ok.mp4") return new Response(sized(MP4, 64 * 1024));
      if (path === "/moved.png") return Response.redirect(`${base}/ok.png`, 302);
      if (path === "/text.png") return new Response("<html>not found</html>", { headers: { "content-type": "image/png" } });
      if (path === "/slow-answer") {
        await Bun.sleep(3_000);
        return new Response(PNG);
      }
      // The first bytes say image, then the rest is late: cut at the image time
      if (path === "/slow-image.png") return stream(sized(PNG, 5_000), 10, 3_000);
      // The first bytes say video, then the rest is late, but within the video time
      if (path === "/late-video.mp4") return stream(sized(MP4, 5_000), 10, 600);
      if (path === "/big-length.png") return new Response(sized(PNG, MEDIA_LIMITS.imageBytes + 1));
      if (path === "/big-stream.png") return stream(sized(PNG, 5_000), MEDIA_LIMITS.imageBytes);
      if (path === "/big-stream.mp4") return stream(sized(MP4, 5_000), 2 * MB);
      if (path === "/big-length.mp4") return new Response(sized(MP4, 2 * MB));
      return new Response("no", { status: 404 });
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "report-media-folder-"));
});

afterAll(() => {
  server.stop(true);
  rmSync(work, { recursive: true, force: true });
});

const take = (markdown: string, limits = LIMITS) => takeMedia(markdown, work, home, folder, limits);
const only = async (src: string, limits = LIMITS): Promise<MediaEntry> => (await take(`![x](${src})`, limits)).entries[0];
const small = { ...LIMITS, mediaBytes: MB };

describe("taking one file", () => {
  const cases: [string, () => string, Partial<{ kind: string; type: string; failed: string }>, typeof LIMITS?][] = [
    ["a local relative PNG", () => "img/a.png", { kind: "image", type: "image/png" }],
    ["a local SVG", () => "b.svg", { kind: "image", type: "image/svg+xml" }],
    ["a local WAV", () => "voice.wav", { kind: "audio", type: "audio/wav" }],
    ["a video over the image limit", () => "fifteen.mp4", { kind: "video", type: "video/mp4", bytes: 15 * MB } as never],
    ["absolute", () => join(work, "img", "a.png"), { type: "image/png" }],
    ["home", () => "~/Pictures/c.png", { type: "image/png" }],
    ["file://", () => `file://${join(work, "img", "a.png")}`, { type: "image/png" }],
    ["missing", () => "nope.png", { failed: "missing" }],
    ["a folder", () => "img", { failed: "missing" }],
    ["not an image, audio or video", () => "notes.txt", { failed: "not-media" }],
    ["an image over 10 MB", () => "over.png", { failed: "too-large-image" }],
    ["a video over 200 MB", () => "over.mp4", { failed: "too-large-media" }],
    ["a download", () => `${base}/ok.png`, { type: "image/png" }],
    ["an SVG served as text", () => `${base}/ok.svg`, { type: "image/svg+xml" }],
    ["a video download", () => `${base}/ok.mp4`, { kind: "video", type: "video/mp4" }],
    ["a redirect", () => `${base}/moved.png`, { type: "image/png" }],
    ["a 404", () => `${base}/missing.png`, { failed: "download-failed" }],
    ["nothing listening", () => "http://127.0.0.1:9/a.png", { failed: "download-failed" }],
    ["a body that isn't media", () => `${base}/text.png`, { failed: "not-media" }],
    ["no answer within the video time", () => `${base}/slow-answer`, { failed: "timeout-media" }],
    ["an image too slow to end: the image time", () => `${base}/slow-image.png`, { failed: "timeout-image" }],
    ["a video late but within its time", () => `${base}/late-video.mp4`, { kind: "video" }],
    ["an image over 10 MB by Content-Length", () => `${base}/big-length.png`, { failed: "too-large-image" }],
    ["an image over 10 MB without Content-Length", () => `${base}/big-stream.png`, { failed: "too-large-image" }],
    ["a video over its limit by Content-Length", () => `${base}/big-length.mp4`, { failed: "too-large-media" }, small],
    ["a video over its limit without Content-Length", () => `${base}/big-stream.mp4`, { failed: "too-large-media" }, small],
    ["an SVG data URL", () => `data:image/svg+xml;base64,${Buffer.from(SVG).toString("base64")}`, { type: "image/svg+xml" }],
    ["a WAV data URL", () => `data:audio/wav;base64,${Buffer.from(WAV).toString("base64")}`, { kind: "audio" }],
    ["ftp", () => "ftp://127.0.0.1/a.png", { failed: "unsupported" }],
  ];
  for (const [name, src, want, limits] of cases) {
    test(name, async () => expect(await only(src(), limits)).toMatchObject(want));
  }
});

describe("taking all of a report's files", () => {
  test("files are numbered in report order, each once, nothing left half-written", async () => {
    const got = await take("![a](img/a.png) ![v](voice.wav) ![m](nope.png) ![a again](img/a.png)");
    expect(got.entries).toEqual([
      { src: "img/a.png", file: "1.png", kind: "image", type: "image/png", bytes: PNG.length },
      { src: "voice.wav", file: "2.wav", kind: "audio", type: "audio/wav", bytes: WAV.length },
      { src: "nope.png", failed: "missing" },
    ]);
    expect(readdirSync(join(folder, "media")).sort()).toEqual(["1.png", "2.wav"]);
    expect(statSync(join(folder, "media", "1.png")).mode & 0o777).toBe(0o600);
    expect(statSync(join(folder, "media")).mode & 0o777).toBe(0o700);
  });

  test("nothing to take: no media folder", async () => {
    expect((await take("# Just text")).entries).toEqual([]);
    expect(existsSync(join(folder, "media"))).toBe(false);
  });

  test("past 50 MB of images: the image that would pass it, in report order; a video still fits", async () => {
    const markdown = [1, 2, 3, 4, 5, 6].map((i) => `![n${i}](nine-${i}.png)`).join("\n\n") + "\n\n![small](img/a.png)\n\n![v](fifteen.mp4)";
    const got = await take(markdown);
    expect(got.entries.map((e) => ("failed" in e ? e.failed : "kept"))).toEqual(["kept", "kept", "kept", "kept", "kept", "total-images", "kept", "kept"]);
    expect(readdirSync(join(folder, "media")).some((n) => n.endsWith(".part"))).toBe(false);
  });

  test("past the total for everything, in report order", async () => {
    const got = await take("![a](twelve-1.mp4) ![b](twelve-2.mp4) ![c](twelve-3.mp4) ![d](img/a.png)", { ...LIMITS, totalBytes: 30 * MB });
    expect(got.entries.map((e) => ("failed" in e ? e.failed : "kept"))).toEqual(["kept", "kept", "total", "kept"]);
  });

  test("the downloads are counted for the message", async () => {
    let said = 0;
    await takeMedia(`![a](${base}/ok.png) ![b](img/a.png) ![c](${base}/missing.png)`, work, home, folder, LIMITS, (n) => (said = n));
    expect(said).toBe(2);
  });
});
