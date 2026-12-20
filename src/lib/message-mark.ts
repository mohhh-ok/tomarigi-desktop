// A translated message with a mark where a part goes that is drawn as its own element (a name kept whole, a title that
// gives way to an ellipsis): the words before and after it, so the order of the words stays the translation's

/** A mark no message has, for a message to be given in place of the part it stands for */
export const MESSAGE_MARK = "\u0001";

export interface AroundMark {
  before: string;
  after: string;
  /** false: the message has no mark, and all of it is `before` */
  found: boolean;
}

/** The message split at its first mark; a second mark stays in `after` */
export function splitAround(message: string, mark: string): AroundMark {
  const at = message.indexOf(mark);
  if (at < 0) return { before: message, after: "", found: false };
  return { before: message.slice(0, at), after: message.slice(at + mark.length), found: true };
}
