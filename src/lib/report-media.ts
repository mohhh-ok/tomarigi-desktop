// A report's images, audio and video (docs/design/reports.md "Images (R13)", "Audio and video (R13)"): found the same
// way by the command that takes them when it sends (skills/tomarigi-report/send.ts) and by the window that shows the
// copies (report-markdown.ts). No DOM, no i18n, no Node: the command and the page both import it
import MarkdownIt, { type Token } from "markdown-it";

export type MediaKind = "image" | "audio" | "video";

export type MediaFailure =
  | "missing"
  | "not-media"
  | "too-large-image"
  | "too-large-media"
  | "total-images"
  | "total"
  | "download-failed"
  | "timeout-image"
  | "timeout-media"
  | "unsupported"
  | "unreadable"
  | "unplayable";

export type TakenMedia = { src: string; file: string; kind: MediaKind; type: string; bytes: number };
export type FailedMedia = { src: string; failed: MediaFailure };
export type MediaEntry = TakenMedia | FailedMedia;

export const MEDIA_LIMITS = {
  imageBytes: 10 * 1024 * 1024,
  mediaBytes: 200 * 1024 * 1024,
  imagesTotalBytes: 50 * 1024 * 1024,
  totalBytes: 500 * 1024 * 1024,
  imageDownloadMs: 15_000,
  mediaDownloadMs: 120_000,
  downloads: 4,
};

export type Sniffed = { kind: MediaKind; type: string; ext: string };

// markdown-it's default, except that `file:` and SVG data are let through so they come out as images: the window never
// loads a src, it only looks the src up among the copies the command took
const BAD_PROTO_RE = /^(vbscript|javascript|data):/;
const GOOD_DATA_RE = /^data:(image\/(gif|png|jpeg|webp|svg\+xml)|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+)[;,]/;

export function reportMarkdown(): MarkdownIt {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  md.validateLink = (url) => {
    const str = url.trim().toLowerCase();
    return BAD_PROTO_RE.test(str) ? GOOD_DATA_RE.test(str) : true;
  };
  return md;
}

function eachImage(tokens: Token[], visit: (token: Token) => void) {
  for (const token of tokens) {
    if (token.type === "image") visit(token);
    if (token.children) eachImage(token.children, visit);
  }
}

/** Each `![…](…)`'s src as markdown-it gives it, once each, in report order */
export function mediaSources(md: MarkdownIt, markdown: string): string[] {
  const seen = new Set<string>();
  eachImage(md.parse(markdown, {}), (token) => {
    const src = token.attrGet("src");
    if (src) seen.add(src);
  });
  return [...seen];
}

export type Source =
  | { kind: "local"; path: string }
  | { kind: "remote"; url: string }
  | { kind: "data"; mime: string; base64: boolean; payload: string }
  | { kind: "unsupported" };

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function joinPath(dir: string, rel: string): string {
  const out: string[] = [];
  for (const p of `${dir}/${rel}`.split("/")) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return `/${out.join("/")}`;
}

/** Where a file comes from. `reportDir` is the folder of the report file as given, `home` the user's home */
export function classifySource(src: string, reportDir: string, home: string): Source {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(src)?.[1]?.toLowerCase();
  if (scheme === "https" || scheme === "http") return { kind: "remote", url: src };
  if (scheme === "data") {
    const m = /^data:([^;,]+)((?:;[^;,]*)*),(.*)$/is.exec(src);
    if (!m) return { kind: "unsupported" };
    return { kind: "data", mime: m[1].toLowerCase(), base64: /;base64/i.test(m[2]), payload: m[3] };
  }
  if (scheme === "file") {
    const path = decode(src.replace(/^file:\/\/(localhost)?/i, "").split(/[?#]/)[0]);
    return path.startsWith("/") ? { kind: "local", path } : { kind: "unsupported" };
  }
  // A Windows drive letter reads as a one-letter scheme
  if (scheme && scheme.length > 1) return { kind: "unsupported" };
  const path = decode(src.split(/[?#]/)[0]);
  if (path.startsWith("/")) return { kind: "local", path: joinPath("/", path) };
  if (path === "~" || path.startsWith("~/")) return { kind: "local", path: joinPath(home, path.slice(1)) };
  return { kind: "local", path: joinPath(reportDir, path) };
}

const at = (bytes: Uint8Array, sig: number[] | string, offset = 0) => {
  const s = typeof sig === "string" ? [...sig].map((c) => c.charCodeAt(0)) : sig;
  return s.every((b, i) => bytes[offset + i] === b);
};
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** An image's kind by its bytes alone; neither a file's extension nor a server's Content-Type is trusted */
export function sniffImage(bytes: Uint8Array): Sniffed | undefined {
  const image = (type: string, ext: string): Sniffed => ({ kind: "image", type, ext });
  if (at(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return image("image/png", "png");
  if (at(bytes, [0xff, 0xd8, 0xff])) return image("image/jpeg", "jpg");
  if (at(bytes, "GIF8")) return image("image/gif", "gif");
  if (at(bytes, "RIFF") && at(bytes, "WEBP", 8)) return image("image/webp", "webp");
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096));
  const rest = head
    .replace(/^﻿/, "")
    .replace(/^\s*<\?xml[\s\S]*?\?>/, "")
    .replace(/^(\s*(<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>))*/i, "")
    .trimStart();
  if (/^<svg[\s>/]/i.test(rest)) return image("image/svg+xml", "svg");
  return undefined;
}

// WebM: a TrackType element (id 0x83, a one-byte size 0x81) of 1 is a video track. The tracks come early in the file;
// none found is taken as video
function webmHasVideo(bytes: Uint8Array): boolean {
  let audio = false;
  for (let i = 0; i + 2 < bytes.length; i++) {
    if (bytes[i] !== 0x83 || bytes[i + 1] !== 0x81) continue;
    if (bytes[i + 2] === 1) return true;
    if (bytes[i + 2] === 2) audio = true;
  }
  return !audio;
}

/** What a file is by its bytes (the first 64 KiB are enough): an image, audio or video the window can show, or
 * undefined. The list is docs/design/reports.md "Audio and video (R13)" */
export function sniffMedia(bytes: Uint8Array): Sniffed | undefined {
  const image = sniffImage(bytes);
  if (image) return image;
  const audio = (type: string, ext: string): Sniffed => ({ kind: "audio", type, ext });
  const video = (type: string, ext: string): Sniffed => ({ kind: "video", type, ext });
  if (at(bytes, "ftyp", 4)) {
    const brand = ascii(bytes, 8, 12);
    if (brand === "qt  ") return video("video/quicktime", "mov");
    if (brand === "M4A " || brand === "M4B ") return audio("audio/mp4", "m4a");
    return video("video/mp4", "mp4");
  }
  if (at(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    if (!ascii(bytes, 0, 64).includes("webm")) return undefined;
    return webmHasVideo(bytes) ? video("video/webm", "webm") : audio("audio/webm", "weba");
  }
  if (at(bytes, "OggS")) return audio("audio/ogg", "ogg");
  if (at(bytes, "RIFF") && at(bytes, "WAVE", 8)) return audio("audio/wav", "wav");
  if (at(bytes, "fLaC")) return audio("audio/flac", "flac");
  if (at(bytes, "ID3")) return audio("audio/mpeg", "mp3");
  if (bytes[0] === 0xff && bytes.length > 1) {
    // ADTS AAC has layer bits 00; MPEG audio (MP3) has them set
    if ((bytes[1] & 0xf6) === 0xf0) return audio("audio/aac", "aac");
    if ((bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0) return audio("audio/mpeg", "mp3");
  }
  return undefined;
}

export const isTaken = (entry: MediaEntry): entry is TakenMedia => "file" in entry;
