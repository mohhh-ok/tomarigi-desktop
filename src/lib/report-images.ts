// A report's images (docs/design/reports.md "Images (R13)"): found the same way by the command that takes them when it
// sends (skills/tomarigi-report/send.ts) and by the window that shows the copies (report-markdown.ts). No DOM, no i18n,
// no Node: the command and the page both import it
import MarkdownIt, { type Token } from "markdown-it";

export type ImageKind = "png" | "jpeg" | "gif" | "webp" | "svg";

export type ImageFailure =
  | "missing"
  | "not-image"
  | "too-large"
  | "total"
  | "download-failed"
  | "timeout"
  | "unsupported"
  | "unreadable";

export type TakenImage = { src: string; file: string; type: string; bytes: number };
export type FailedImage = { src: string; failed: ImageFailure };
export type ImageEntry = TakenImage | FailedImage;

export const IMAGE_LIMITS = {
  imageBytes: 10 * 1024 * 1024,
  totalBytes: 50 * 1024 * 1024,
  downloadMs: 15_000,
  downloads: 4,
};

export const MIME: Record<ImageKind, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

export const EXTENSION: Record<ImageKind, string> = { png: "png", jpeg: "jpg", gif: "gif", webp: "webp", svg: "svg" };

// markdown-it's default, except that `file:` and SVG data are let through so they come out as images: the window never
// loads a src, it only looks the src up among the copies the command took
const BAD_PROTO_RE = /^(vbscript|javascript|data):/;
const GOOD_DATA_RE = /^data:image\/(gif|png|jpeg|webp|svg\+xml)[;,]/;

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

/** Each image's src as markdown-it gives it, once each, in report order */
export function imageSources(md: MarkdownIt, markdown: string): string[] {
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
  const parts = `${dir}/${rel}`.split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return `/${out.join("/")}`;
}

/** Where an image comes from. `reportDir` is the folder of the report file as given, `home` the user's home */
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

const startsWith = (bytes: Uint8Array, sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);

/** The kind of image by its bytes alone; neither a file's extension nor a server's Content-Type is trusted */
export function sniffImage(bytes: Uint8Array): ImageKind | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "gif";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096));
  const rest = head
    .replace(/^﻿/, "")
    .replace(/^\s*<\?xml[\s\S]*?\?>/, "")
    .replace(/^(\s*(<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>))*/i, "")
    .trimStart();
  if (/^<svg[\s>/]/i.test(rest)) return "svg";
  return undefined;
}

export const isTaken = (entry: ImageEntry): entry is TakenImage => "file" in entry;

/** The name a kept image is written under in `<report>/images/`; the window may read only names of this shape */
export const IMAGE_FILE_RE = /^[0-9]+\.(png|jpg|gif|webp|svg)$/;
