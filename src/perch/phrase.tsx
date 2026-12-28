// The one part that draws a text broken only between phrases (docs/design/concierge.md "Concierge"): the Concierge tab's
// bubble and the Requests tab draw their texts through it, so a text added later can't miss the attribute
import type { ClipboardEvent, Ref } from "react";
import { uiLanguage } from "@/lib/i18n";
import { splitAround } from "@/lib/message-mark";
import { hasPhrases, NO_BREAK_SPACE, PHRASE_BREAK, phraseBreaks } from "@/lib/phrase-break";

/** `text` after `prefix` (「: 」, a space) as drawn: a Japanese or Chinese text with U+200B between its phrases and U+00A0
    for a space inside one next to a kana or kanji, so a line breaks only between phrases in WebKit too
    (lib/phrase-break.ts). Only what is drawn here gets them */
export const drawn = (text: string, prefix = "") => `${prefix}${phraseBreaks(text, uiLanguage())}`;

/**
 * A text with phrases is in a part with `data-phrased`, which gives it `word-break: keep-all` (styles/phrase.css); other
 * text gets none, so English wraps as before (in WebKit keep-all also stops the break after a hyphen). A part of its own
 * only when it has phrases, or when `className` or `spanRef` asks for one
 */
export function Phrase({
  text,
  prefix,
  className,
  spanRef,
}: {
  text: string;
  prefix?: string;
  className?: string;
  spanRef?: Ref<HTMLSpanElement>;
}) {
  const phrases = hasPhrases(text);
  if (!phrases && !className && !spanRef) return drawn(text, prefix);
  return (
    <span ref={spanRef} className={className} data-phrased={phrases ? "" : undefined}>
      {drawn(text, prefix)}
    </span>
  );
}

/** `onCopy` of a part whose text is there to be selected and copied by hand: without the characters it is drawn with */
export function copyAsWritten(e: ClipboardEvent) {
  const selected = e.currentTarget.ownerDocument.getSelection()?.toString();
  if (!selected) return;
  e.clipboardData.setData("text/plain", selected.replaceAll(PHRASE_BREAK, "").replaceAll(NO_BREAK_SPACE, " "));
  e.preventDefault();
}

const CJK_EDGE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const glued = (spaces: string, touchesCjk: boolean) => (touchesCjk ? NO_BREAK_SPACE.repeat(spaces.length) : spaces);

/** A name's spaces made no-break spaces: a line broken inside 「codex-close-check 2」 left the 「2」 that tells it from
    「codex-close-check」 on the next line. Its hyphens still break */
export const unbrokenName = (name: string) => name.replace(/ /g, NO_BREAK_SPACE);

/**
 * A message with `name` put where `mark` is: the words around it break only between phrases, the name not at its spaces
 * (`unbrokenName`) nor through keep-all (which would stop a long name breaking after its hyphens in WebKit). Split off, the space between the name and a particle
 * (「 から」) would start a phrase and so be breakable, leaving 「から」 alone at a line's start; it is kept from breaking
 * when it touches a kana or kanji, as it would be with the whole message drawn as one
 */
export function PhraseAround({ text, mark, name }: { text: string; mark: string; name: string }) {
  const { before, after } = splitAround(text, mark);
  const [, beforeText = "", beforeSpaces = ""] = /^(.*?)(\s*)$/su.exec(before) ?? [];
  const [, afterSpaces = "", afterText = ""] = /^(\s*)(.*)$/su.exec(after) ?? [];
  return (
    <>
      {beforeText && <Phrase text={beforeText} />}
      {glued(beforeSpaces, CJK_EDGE.test(beforeText.at(-1) ?? ""))}
      {unbrokenName(name)}
      {glued(afterSpaces, CJK_EDGE.test(afterText[0] ?? ""))}
      {afterText && <Phrase text={afterText} />}
    </>
  );
}
