// Buttons the agent puts in a report (docs/design/reports.md "Buttons the agent puts in a report (R25)"): the syntax
// `:button[<words>]` (the inline form of the generic directive proposed for CommonMark), and what a press does
import type { MarkdownIt } from "markdown-it";

const BUTTON = ":button[";
const INPUT = ":input[";
// What a backslash escapes in CommonMark
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
/** The longest a button's words may be written, escapes included */
export const MAX_SCAN = 1000;

/** Which button made a comment: its place among the report's buttons (`data-button`) and its words */
export interface ButtonRef {
  at: number;
  words: string;
}

interface Pressable {
  id: string;
  comment: string;
  attachments?: unknown[];
  button?: ButtonRef;
}

/** What pressing button `at` does: add its comment; take it away while it is as the button made it; else show it, so
 * a press never loses what the user wrote */
export function pressOf(comments: readonly Pressable[], at: number): { do: "add" } | { do: "remove" | "show"; id: string } {
  const c = comments.find((x) => x.button?.at === at);
  if (!c) return { do: "add" };
  const asMade = c.comment === c.button!.words && !(c.attachments?.length ?? 0);
  return { do: asMade ? "remove" : "show", id: c.id };
}

/** The buttons shown pressed: those a comment in the draft was made by */
export const pressedButtons = (comments: readonly Pressable[]): Set<number> =>
  new Set(comments.flatMap((c) => (c.button ? [c.button.at] : [])));

/** A heading's text without its buttons' words, so a heading with a button still names its section as written */
export function headingText(h: Element): string {
  if (!h.querySelector(".report-button")) return h.textContent ?? "";
  const copy = h.cloneNode(true) as Element;
  for (const b of copy.querySelectorAll(".report-button")) b.remove();
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** One inline rule, before `linkify`, which a `:` would reach first. Inside a link's text nothing is a button: it would
 * be a control inside a link */
export function reportButtons(md: MarkdownIt) {
  md.inline.ruler.before("linkify", "report_button", (state, silent) => {
    if (state.linkLevel > 0) return false;
    const src = state.src;
    const input = src.startsWith(INPUT, state.pos);
    if (!input && !src.startsWith(BUTTON, state.pos)) return false;
    let i = state.pos + (input ? INPUT : BUTTON).length;
    // Many `:button[` with no `]` would each scan to the end of the paragraph: a cap keeps a report's layout linear
    const end = Math.min(state.posMax, i + MAX_SCAN);
    let depth = 1;
    let words = "";
    while (i < end) {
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
    if (i >= end) return false;
    const folded = words.replace(/\s+/g, " ").trim();
    if (!folded) return false;
    const attrs = input ? null : attributesAt(src, i + 1, state.posMax);
    if (!silent) {
      const token = input ? state.push("report_input", "label", 0) : state.push("report_button", "button", 0);
      token.content = folded;
      token.meta = { kind: attrs?.kind ?? "other" };
    }
    state.pos = attrs ? attrs.end : i + 1;
    return true;
  });
}

/** The three looks a button can have (R25); the kind changes nothing but the look */
export const BUTTON_KINDS = ["go", "no", "other"] as const;
export type ButtonKind = (typeof BUTTON_KINDS)[number];
/** How far after `{` its `}` may be: braces not closed by then stay text after the button */
export const MAX_ATTRIBUTES = 100;

/** The directive's attributes `{…}` right after a button's `]` (at `pos`): the first class that is a kind, else other;
 * the rest is read and dropped. Null when there are none, or the `{` isn't closed in time, so they stay text */
export function attributesAt(src: string, pos: number, max: number): { kind: ButtonKind; end: number } | null {
  if (src[pos] !== "{") return null;
  // Searched only as far as the cap, so many `{` never closed don't each scan to the end of the paragraph
  const inside = src.slice(pos + 1, Math.min(max, pos + 1 + MAX_ATTRIBUTES)).indexOf("}");
  if (inside < 0) return null;
  const close = pos + 1 + inside;
  const kind = src
    .slice(pos + 1, close)
    .split(/\s+/)
    .filter((part) => part.startsWith("."))
    .map((part) => part.slice(1).toLowerCase())
    .find((name): name is ButtonKind => (BUTTON_KINDS as readonly string[]).includes(name));
  return { kind: kind ?? "other", end: close + 1 };
}
