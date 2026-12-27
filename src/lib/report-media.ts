// A report's images, audio and video as the window finds them (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"). The command that takes them is Rust (src-tauri/report-send); it must find the very src this gives, which
// tests/fixtures/reports/sources.json checks on both sides. No DOM, no i18n
import markdownit, { type MarkdownIt, type Token } from "markdown-it";
import { reportButtons } from "./report-buttons";

export type MediaKind = "image" | "audio" | "video";

// The `-image` reasons are written no more (images have the media limits); a report written before may still hold them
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

// Japanese text runs straight on from a URL, so a URL ends at whitespace, at characters a URL never has, and at
// hiragana, CJK punctuation and full-width forms; kanji and katakana are kept, as a path can be written in them
const URL_STOP = /[\s<>"{}|\\^`　-ゟ＀-￯]/;
const HOST_CHAR = /[A-Za-z0-9.\-:@[\]%_~!$&'()*+,;=]/;
const TRAILING = /[.,;:!?']$/;
const PAIRS: Record<string, string> = { ")": "(", "]": "[" };

const count = (s: string, c: string) => s.split(c).length - 1;

/** How many characters after `http:` or `https:` (at `pos` in `text`) are the URL: `//`, an ASCII host, then a path,
 * query or fragment, less trailing punctuation and a closing bracket with no partner. 0: no URL */
export function urlTail(text: string, pos: number): number {
  if (!text.startsWith("//", pos)) return 0;
  let end = pos + 2;
  while (end < text.length && HOST_CHAR.test(text[end])) end++;
  if (end === pos + 2) return 0;
  if (end < text.length && "/?#".includes(text[end])) {
    while (end < text.length && !URL_STOP.test(text[end])) end++;
  }
  let url = text.slice(pos, end);
  for (;;) {
    const last = url.at(-1) ?? "";
    if (TRAILING.test(last)) url = url.slice(0, -1);
    else if (PAIRS[last] && count(url, last) > count(url, PAIRS[last])) url = url.slice(0, -1);
    else break;
  }
  return url.length > 2 ? url.length : 0;
}

// Hiragana, and 々 (U+3005): what URL_STOP ends a URL at but a path in Japanese has
const KANA = /[\u3040-\u309f\u3005]/g;

/** Whether `text` is, as a whole, one URL with hiragana in its path: read as plain letters there, `urlTail` takes all of
 * it, and the path ends in `/`, as words right after a URL (`https://a.b/xを開く`) don't (docs/design/reports.md "Plain
 * URLs") */
export function isKanaPathUrl(text: string): boolean {
  const scheme = /^https?:(?=\/\/)/i.exec(text)?.[0].length;
  if (!scheme) return false;
  const query = text.search(/[?#]/);
  const path = query < 0 ? text : text.slice(0, query);
  const kana = path.search(KANA);
  const pathStart = path.indexOf("/", scheme + 2);
  if (kana < 0 || pathStart < 0 || kana < pathStart || !path.endsWith("/") || text.includes("://", scheme + 2)) return false;
  return urlTail(path.replace(KANA, "a") + text.slice(path.length), scheme) === text.length - scheme;
}

/** `url` as a link's `href`, or "" when it can't be one */
function linkHref(md: MarkdownIt, url: string): string {
  const href = md.normalizeLink(url);
  return md.validateLink(href) ? href : "";
}

/** Makes the two tokens around a link's text what markdown-it's linkify gives them */
function asAutoLink(open: Token, close: Token, href: string) {
  open.attrs = [["href", href]];
  for (const token of [open, close]) {
    token.markup = "linkify";
    token.info = "auto";
  }
}

// A line that is one URL with hiragana in its path is a link to its end. An inline rule, as linkify's validate isn't
// told what stands before the URL
function linkKanaPathLines(md: MarkdownIt) {
  md.inline.ruler.before("text", "kana_path_url", (state, silent) => {
    if (state.linkLevel > 0 || !/^http/i.test(state.src.slice(state.pos, state.pos + 4))) return false;
    let before = state.pos;
    while (before > 0 && state.src[before - 1] === " ") before--;
    if (before > 0 && state.src[before - 1] !== "\n") return false;
    const newline = state.src.indexOf("\n", state.pos);
    const url = state.src.slice(state.pos, newline < 0 ? state.posMax : Math.min(newline, state.posMax)).trimEnd();
    if (!isKanaPathUrl(url)) return false;
    const href = linkHref(md, url);
    if (!href) return false;
    if (!silent) {
      const open = state.push("link_open", "a", 1);
      state.push("text", "", 0).content = md.normalizeLinkText(url);
      asAutoLink(open, state.push("link_close", "a", -1), href);
    }
    state.pos += url.length;
    return true;
  });
}

// Inline code that is one URL and nothing else becomes a link around the code (docs/design/reports.md "Plain URLs")
function linkCodeUrls(md: MarkdownIt) {
  const wholeUrl = (text: string) => {
    if (isKanaPathUrl(text)) return text;
    const match = md.linkify.matchAtStart(text);
    return match && match.lastIndex === text.length ? match.url : "";
  };
  md.core.ruler.after("linkify", "code_url", (state) => {
    for (const block of state.tokens) {
      if (block.type !== "inline" || !block.children) continue;
      const out: Token[] = [];
      for (const token of block.children) {
        const url = token.type === "code_inline" ? wholeUrl(token.content) : "";
        const href = url && linkHref(md, url);
        if (!href) {
          out.push(token);
          continue;
        }
        const open = new state.Token("link_open", "a", 1);
        const close = new state.Token("link_close", "a", -1);
        asAutoLink(open, close, href);
        out.push(open, token, close);
      }
      block.children = out;
    }
  });
}

export function reportMarkdown(): MarkdownIt {
  const md = markdownit({ html: false, linkify: true, typographer: false });
  md.validateLink = (url) => {
    const str = url.trim().toLowerCase();
    return BAD_PROTO_RE.test(str) ? GOOD_DATA_RE.test(str) : true;
  };
  // Only a URL written with its scheme: with fuzzy links on, file names like README.md became links
  md.linkify
    .set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false })
    .add("http:", { validate: urlTail })
    .add("https:", { validate: urlTail })
    .add("ftp:", null)
    .add("//", null);
  linkKanaPathLines(md);
  linkCodeUrls(md);
  reportButtons(md);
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
    const src = attrText(token, "src");
    if (src) seen.add(src);
  });
  return [...seen];
}

/** An attribute as text: markdown-it types a value as a string or a number, as a plugin may set either */
export function attrText(token: Token, name: string): string | undefined {
  const value = token.attrGet(name);
  return value === null ? undefined : String(value);
}

export const isTaken = (entry: MediaEntry): entry is TakenMedia => "file" in entry;
