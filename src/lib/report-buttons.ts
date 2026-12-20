// Buttons the agent puts in a report (docs/design/reports.md "Buttons the agent puts in a report (R25)"): the syntax
// `:button[<words>]` (the inline form of the generic directive proposed for CommonMark), and what a press does
import type { MarkdownIt } from "markdown-it";

const START = ":button[";
// What a backslash escapes in CommonMark
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;

/** One inline rule, before `linkify`, which a `:` would reach first. Inside a link's text nothing is a button: it would
 * be a control inside a link */
export function reportButtons(md: MarkdownIt) {
  md.inline.ruler.before("linkify", "report_button", (state, silent) => {
    if (state.linkLevel > 0) return false;
    const src = state.src;
    if (!src.startsWith(START, state.pos)) return false;
    let i = state.pos + START.length;
    let depth = 1;
    let words = "";
    while (i < state.posMax) {
      const c = src[i];
      if (c === "\\" && i + 1 < state.posMax && ASCII_PUNCT.test(src[i + 1])) {
        words += src[i + 1];
        i += 2;
        continue;
      }
      if (c === "[") depth++;
      else if (c === "]" && --depth === 0) break;
      words += c;
      i++;
    }
    if (i >= state.posMax) return false;
    const folded = words.replace(/\s+/g, " ").trim();
    if (!folded) return false;
    if (!silent) state.push("report_button", "button", 0).content = folded;
    state.pos = i + 1;
    return true;
  });
}
