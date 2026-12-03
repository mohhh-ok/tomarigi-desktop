// Lays out a report's Markdown for the report window (docs/design/reports.md "The report window"). An agent writes the
// report and may carry text from outside, so nothing in it is run or loaded: raw HTML is text, images are their alt
// text, and links only open on a click (report-app.tsx). Each block carries its source lines for placing comments
import MarkdownIt from "markdown-it";
import { t } from "./i18n";

let md: MarkdownIt | undefined;

function renderer(): MarkdownIt {
  if (md) return md;
  md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  md.core.ruler.push("source_lines", (state) => {
    for (const token of state.tokens) {
      if (token.map && (token.nesting === 1 || token.type === "fence" || token.type === "code_block" || token.type === "hr")) {
        token.attrSet("data-lines", `${token.map[0] + 1} ${token.map[1]}`);
      }
    }
  });
  md.renderer.rules.image = (tokens, idx) =>
    `<span class="report-image-alt">${md!.utils.escapeHtml(t("reportImage", tokens[idx].content || "—"))}</span>`;
  return md;
}

export function renderReport(markdown: string): string {
  return renderer().render(markdown);
}
