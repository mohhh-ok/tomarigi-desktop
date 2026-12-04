// A report's images, audio and video as the window finds them (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"). The command that takes them is Rust (src-tauri/report-send); it must find the very src this gives, which
// tests/fixtures/reports/sources.json checks on both sides. No DOM, no i18n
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
  | "outside"
  | "redirect"
  | "sign-in"
  | "place-changed"
  | "unreadable"
  | "unplayable";

// remote: on the network, fetched by the app on the window's button; with neither file nor failed it waits for it
// name: what it is attached as when dragged onto a comment (R15), given by the app when the src tells it
export type TakenMedia = { src: string; file: string; kind: MediaKind; type: string; bytes: number; remote?: true; name?: string };
export type FailedMedia = { src: string; failed: MediaFailure; remote?: true; retry?: true };
export type WaitingMedia = { src: string; remote: true };
export type MediaEntry = TakenMedia | FailedMedia | WaitingMedia;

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

export const isTaken = (entry: MediaEntry): entry is TakenMedia => "file" in entry;
