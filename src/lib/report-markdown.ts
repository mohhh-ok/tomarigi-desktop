// Lays out a report's Markdown for the report window (docs/design/reports.md "The report window"). An agent writes the
// report and may carry text from outside, so nothing in it is run or loaded: raw HTML is text, an image, audio or video
// is shown only from the copy the command took when it sent (read through the tomarigi-report scheme, "Audio and video
// (R13)"), and links only open on a click (report-app.tsx). Each block carries its source lines for placing comments
import type MarkdownIt from "markdown-it";
import { t, type MessageName } from "./i18n";
import { reportMarkdown, type MediaFailure, type MediaKind } from "./report-media";

/** How the window has each file: the URL of its copy, or why there is none */
export type ShownMedia =
  | { src: string; url: string; kind: MediaKind }
  | { src: string; failed: MediaFailure }
  // On the network and not fetched yet: its host stands in its place until the user presses the window's button
  | { src: string; waiting: string };

// The copies' URLs: the scheme on macOS and Linux, its http form on Windows, and blob for the browser mock
const COPY_URL = /^(tomarigi-report:\/\/localhost\/|http:\/\/tomarigi-report\.localhost\/|blob:)/;

let md: MarkdownIt | undefined;
let shown: Map<string, ShownMedia> | undefined;

const WHY: Record<MediaFailure, MessageName> = {
  missing: "reportMediaWhyMissing",
  "not-media": "reportMediaWhyNotMedia",
  "too-large-image": "reportMediaWhyTooLargeImage",
  "too-large-media": "reportMediaWhyTooLargeMedia",
  "total-images": "reportMediaWhyTotalImages",
  total: "reportMediaWhyTotal",
  "download-failed": "reportMediaWhyDownloadFailed",
  "timeout-image": "reportMediaWhyTimeoutImage",
  "timeout-media": "reportMediaWhyTimeoutMedia",
  unsupported: "reportMediaWhyUnsupported",
  outside: "reportMediaWhyOutside",
  redirect: "reportMediaWhyRedirect",
  "sign-in": "reportMediaWhySignIn",
  "place-changed": "reportMediaWhyPlaceChanged",
  unreadable: "reportMediaWhyUnreadable",
  unplayable: "reportMediaWhyUnplayable",
};

function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Why a file isn't shown, in the user's language */
export const whyText = (failed: MediaFailure): string => t(WHY[failed]);

/** The same reason without "Not included: ", for a list whose heading already says they weren't shown */
export const bareWhyText = (failed: MediaFailure): string => t(WHY[failed].replace("reportMediaWhy", "reportRemoteWhy") as MessageName);

/** What stands for a file that isn't shown: its alt text, and why when it is known, or the host it waits to be fetched from */
export function notShownHtml(alt: string, failed?: MediaFailure, host?: string): string {
  const text = `<span class="report-image-alt">${escape(t("reportImage", alt || "—"))}</span>`;
  const note = failed ? t(WHY[failed]) : (host ?? "");
  return failed || host ? `${text} <span class="report-image-note">(${escape(note)})</span>` : text;
}

function renderer(): MarkdownIt {
  if (md) return md;
  md = reportMarkdown();
  md.core.ruler.push("source_lines", (state) => {
    for (const token of state.tokens) {
      if (token.map && (token.nesting === 1 || token.type === "fence" || token.type === "code_block" || token.type === "hr")) {
        token.attrSet("data-lines", `${token.map[0] + 1} ${token.map[1]}`);
      }
    }
  });
  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx];
    const alt = token.content;
    const file = shown?.get(token.attrGet("src") ?? "");
    if (file && "waiting" in file) return notShownHtml(alt, undefined, file.waiting);
    if (!file || "failed" in file || !COPY_URL.test(file.url)) return notShownHtml(alt, file && "failed" in file ? file.failed : undefined);
    const title = token.attrGet("title");
    const titled = title ? ` title="${escape(title)}"` : "";
    const src = escape(file.url);
    // Players have controls and never play by themselves; preload reads only the length and the first frame
    if (file.kind === "video")
      return `<video class="report-video" src="${src}" controls preload="metadata" playsinline aria-label="${escape(alt)}"${titled}></video>`;
    if (file.kind === "audio")
      return `<audio class="report-audio" src="${src}" controls preload="metadata" aria-label="${escape(alt)}"${titled}></audio>`;
    // Alone in its paragraph (a link around it aside), an image stands as a block; with text around, it stays in the line
    const alone = tokens.every(
      (o, i) => i === idx || o.type === "link_open" || o.type === "link_close" || o.type === "softbreak" || (o.type === "text" && !o.content.trim()),
    );
    return `<img class="report-image${alone ? " report-image-block" : ""}" src="${src}" alt="${escape(alt)}"${titled}>`;
  };
  return md;
}

/** `media` undefined: the report was sent by a command that took nothing, and each shows as its alt text alone */
export function renderReport(markdown: string, media?: ShownMedia[]): string {
  const r = renderer();
  shown = media ? new Map(media.map((m) => [m.src, m])) : undefined;
  try {
    return r.render(markdown);
  } finally {
    shown = undefined;
  }
}
