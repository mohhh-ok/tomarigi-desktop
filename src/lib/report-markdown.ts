// Lays out a report's Markdown for the report window (docs/design/reports.md "The report window"). An agent writes the
// report and may carry text from outside, so nothing in it is run or loaded: raw HTML is text, an image, audio or video
// is shown only from the copy the command took when it sent (read through the tomarigi-report scheme, "Audio and video
// (R13)"), and links only open on a click (report-app.tsx). Each block carries its source lines for placing comments
import type { MarkdownIt } from "markdown-it";
import { t, type MessageName } from "./i18n";
import type { ButtonKind } from "./report-buttons";
import { attrText, reportMarkdown, type MediaFailure, type MediaKind } from "./report-media";

/** How the window has each file: the URL of its copy, or why there is none */
export type ShownMedia =
  // file: the copy's name in the report's folder, by which a drag names it to the app (R15); name: what it is attached
  // as, when the app could tell it from the src
  | { src: string; url: string; kind: MediaKind; file?: string; name?: string }
  | { src: string; failed: MediaFailure }
  // On the network and not fetched yet: its host stands in its place until the user presses the window's button
  | { src: string; waiting: string };

// The copies' URLs: the scheme on macOS and Linux, its http form on Windows, and blob for the browser mock
const COPY_URL = /^(tomarigi-report:\/\/localhost\/|http:\/\/tomarigi-report\.localhost\/|blob:)/;

let md: MarkdownIt | undefined;
let shown: Map<string, ShownMedia> | undefined;
// The tabs' label while a report renders: they also say the media can go to another app where it can (issue #47)
let dragLabel: string | undefined;
let buttonCount = 0;
let fieldCount = 0;
let secretCount = 0;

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

/** The message that names why a media isn't shown */
export const mediaWhyKey = (failed: MediaFailure): MessageName => WHY[failed];

function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Why a file isn't shown, in the user's language */
export const whyText = (failed: MediaFailure): string => t(mediaWhyKey(failed));

/** The same reason without "Not included: ", for a list whose heading already says they weren't shown */
export const bareWhyText = (failed: MediaFailure): string => t(mediaWhyKey(failed).replace("reportMediaWhy", "reportRemoteWhy") as MessageName);

// Material "Drag Indicator", the grip a media is dragged by
export const GRIP =
  '<svg class="report-media-grip-icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M11 18c0 1.1-.9 2-2 2s-2-.9-2-2 .9-2 2-2 2 .9 2 2zm-2-8c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm6 4c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>';

/** A copy that can be dragged onto a comment or the note (R15): what names it to the app, and the name its tab shows */
export interface Draggable {
  file: string;
  kind: MediaKind;
  name?: string;
  /** What the tab says it does (`aria-label`, `title`); the default says onto a comment */
  label?: string;
}

// Material "Open In Full"
const ENLARGE_ICON =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M21 11V3h-8l3.29 3.29-10 10L3 13v8h8l-3.29-3.29 10-10z"/></svg>';

/** The button that shows an image or a video enlarged (R18). Beside the tab, not in it: the tab is a drag handle */
export function enlargeButtonHtml(): string {
  const label = escape(t("reportMediaEnlarge"));
  return `<button type="button" class="report-media-enlarge" aria-label="${label}" title="${label}">${ENLARGE_ICON}</button>`;
}

// Material "Content Copy"
const COPY_ICON =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>';

/** A code block with its Copy button. The label is drawn by CSS from `data-label`, as a media tab's name is, so a
 * selection across the button doesn't quote it */
function withCopyButton(pre: string): string {
  const label = escape(t("reportBoxCopy"));
  return `<div class="report-code">${pre}<button type="button" class="report-code-copy" aria-label="${label}" data-label="${label}">${COPY_ICON}</button></div>`;
}

/** A media wrapped with its tab (R15) when the report has its copy (`d`), and with the enlarge button (R18) when it is
 * shown in place (`zoom`). `block`: on a line of its own, the tab over its top-left corner; else in the line, the tab
 * before it. The tab's name is drawn by CSS from `data-name`, not a text node, so a selection across it doesn't quote
 * it (a quote is `Range.toString()`, which takes every text node) */
export function draggableHtml(d: Draggable | undefined, alt: string, inner: string, block: boolean, extra = "", zoom = false): string {
  let tab = "";
  let attrs = "";
  if (d) {
    const label = escape(d.label ?? t("reportMediaDragLabel"));
    const name = escape(d.name || alt || d.kind);
    tab = `<span class="report-media-handle" data-media-drag role="img" aria-label="${label}" title="${label}">${GRIP}<span class="report-media-handle-name" data-name="${name}"></span></span>`;
    attrs = ` data-media="${escape(d.file)}" data-media-kind="${d.kind}" data-alt="${escape(alt)}"`;
  }
  if (zoom) attrs += " data-zoom";
  const button = zoom ? enlargeButtonHtml() : "";
  return `<span class="report-media ${block ? "report-media-block" : "report-media-inline"}${extra}"${attrs}>${tab}${button}${inner}</span>`;
}

/** What stands for a file that isn't shown: its alt text, and why when it is known, or the host it waits to be fetched
 * from. One whose copy the report has (`drag`: the window can't show or play it) keeps its tab to drag it by */
export function notShownHtml(alt: string, failed?: MediaFailure, host?: string, drag?: Draggable): string {
  const text = `<span class="report-image-alt">${escape(t("reportImage", alt || "—"))}</span>`;
  const note = failed ? whyText(failed) : (host ?? "");
  const shown = failed || host ? `${text} <span class="report-image-note">(${escape(note)})</span>` : text;
  if (!drag) return shown;
  return draggableHtml(drag, alt, shown, false, " report-media-alt");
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
  for (const rule of ["fence", "code_block"] as const) {
    const block = md.renderer.rules[rule]!;
    md.renderer.rules[rule] = (...args) => withCopyButton(block(...args));
  }
  // A button's place among the report's buttons is what a comment made by it keeps (R25)
  md.renderer.rules.report_input = (tokens, idx) =>
    `<label class="report-field"><span>${escape(tokens[idx].content)}</span><textarea rows="2" data-field="${fieldCount++}"></textarea></label>`;
  // The label is the report's text; what stands after it is drawn into the empty element (report-secret-field.tsx)
  md.renderer.rules.report_secret = (tokens, idx) =>
    `<span class="report-secret"><span class="report-secret-label">${escape(tokens[idx].content)}</span><span class="report-secret-ui" data-secret="${secretCount++}"></span></span>`;
  md.renderer.rules.report_button = (tokens, idx) =>
    `<button type="button" class="report-button" data-kind="${(tokens[idx].meta as { kind: ButtonKind } | null)?.kind ?? "other"}" data-button="${buttonCount++}" aria-pressed="false">${escape(tokens[idx].content)}</button>`;
  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx];
    const alt = token.content;
    const file = shown?.get(attrText(token, "src") ?? "");
    if (file && "waiting" in file) return notShownHtml(alt, undefined, file.waiting);
    if (!file || "failed" in file || !COPY_URL.test(file.url)) return notShownHtml(alt, file && "failed" in file ? file.failed : undefined);
    const title = attrText(token, "title");
    const titled = title ? ` title="${escape(title)}"` : "";
    const src = escape(file.url);
    const drag: Draggable | undefined = file.file ? { file: file.file, kind: file.kind, name: file.name, label: dragLabel } : undefined;
    // Players have controls and never play by themselves; preload reads only the length and the first frame. A player is
    // dragged by its tab only, as the page can't tell its controls from its picture (R15)
    if (file.kind === "video" || file.kind === "audio") {
      const player =
        file.kind === "video"
          ? `<video class="report-video" src="${src}" controls preload="metadata" playsinline aria-label="${escape(alt)}"${titled}></video>`
          : `<audio class="report-audio" src="${src}" controls preload="metadata" aria-label="${escape(alt)}"${titled}></audio>`;
      if (file.kind === "audio") return drag ? draggableHtml(drag, alt, player, true) : player;
      return draggableHtml(drag, alt, player, true, "", true);
    }
    // Alone in its paragraph (a link around it aside), an image stands as a block; with text around, it stays in the line
    const alone = tokens.every(
      (o, i) => i === idx || o.type === "link_open" || o.type === "link_close" || o.type === "softbreak" || (o.type === "text" && !o.content.trim()),
    );
    // Dragged by its tab only, not by the image itself (R15)
    const dragged = drag ? ` draggable="false"` : "";
    const img = `<img class="report-image${alone ? " report-image-block" : ""}" src="${src}" alt="${escape(alt)}"${titled}${dragged}>`;
    return draggableHtml(drag, alt, img, alone, "", true);
  };
  return md;
}

/** `media` undefined: the report was sent by a command that took nothing, and each shows as its alt text alone */
export function renderReport(markdown: string, media?: ShownMedia[], dragOut = false): string {
  const r = renderer();
  dragLabel = dragOut ? t("reportMediaDragLabelAll") : undefined;
  shown = media ? new Map(media.map((m) => [m.src, m])) : undefined;
  buttonCount = 0;
  fieldCount = 0;
  secretCount = 0;
  try {
    return r.render(markdown);
  } finally {
    shown = undefined;
    dragLabel = undefined;
  }
}
