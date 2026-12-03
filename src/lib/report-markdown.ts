// Lays out a report's Markdown for the report window (docs/design/reports.md "The report window"). An agent writes the
// report and may carry text from outside, so nothing in it is run or loaded: raw HTML is text, an image is shown only
// from the copy the command took when it sent (a blob URL made by the window, "Images (R13)"), and links only open on a
// click (report-app.tsx). Each block carries its source lines for placing comments
import type MarkdownIt from "markdown-it";
import { t, type MessageName } from "./i18n";
import { reportMarkdown, type ImageFailure } from "./report-images";

/** How the window has each image: a blob URL of its copy, or why there is none */
export type ShownImage = { src: string; url: string } | { src: string; failed: ImageFailure };

let md: MarkdownIt | undefined;
let shown: Map<string, ShownImage> | undefined;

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
    const esc = md!.utils.escapeHtml;
    const alt = token.content || "—";
    const image = shown?.get(token.attrGet("src") ?? "");
    if (image && "url" in image && image.url.startsWith("blob:")) {
      const title = token.attrGet("title");
      // Alone in its paragraph (a link around it aside), it stands as a block; with text around, it stays in the line
      const alone = tokens.every(
        (t, i) => i === idx || t.type === "link_open" || t.type === "link_close" || t.type === "softbreak" || (t.type === "text" && !t.content.trim()),
      );
      return `<img class="report-image${alone ? " report-image-block" : ""}" src="${esc(image.url)}" alt="${esc(token.content)}"${title ? ` title="${esc(title)}"` : ""}>`;
    }
    const text = `<span class="report-image-alt">${esc(t("reportImage", alt))}</span>`;
    if (!image || !("failed" in image)) return text;
    return `${text} <span class="report-image-note">(${esc(t(WHY[image.failed]))})</span>`;
  };
  return md;
}

const WHY: Record<ImageFailure, MessageName> = {
  missing: "reportImageWhyMissing",
  "not-image": "reportImageWhyNotImage",
  "too-large": "reportImageWhyTooLarge",
  total: "reportImageWhyTotal",
  "download-failed": "reportImageWhyDownloadFailed",
  timeout: "reportImageWhyTimeout",
  unsupported: "reportImageWhyUnsupported",
  unreadable: "reportImageWhyUnreadable",
};

/** `images` undefined: the report was sent by a command that took no images, and each shows as its alt text alone */
export function renderReport(markdown: string, images?: ShownImage[]): string {
  const r = renderer();
  shown = images ? new Map(images.map((i) => [i.src, i])) : undefined;
  try {
    return r.render(markdown);
  } finally {
    shown = undefined;
  }
}
