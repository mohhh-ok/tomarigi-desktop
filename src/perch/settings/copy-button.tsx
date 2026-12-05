// A button that copies a text and says so for a moment: the settings file's paths and instruction, and the reports
// section's text to paste (R19)
import { useEffect, useRef, useState } from "react";
import { MdCheckCircle, MdContentCopy } from "react-icons/md";
import { t } from "@/lib/i18n";
import { copyText } from "@/lib/clipboard";

export function CopyButton({ text, label, main = false }: { text: string; label: string; main?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const copy = async (doc: Document) => {
    if (!(await copyText(text, doc))) return console.warn("[tomarigi] failed to copy");
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1_500);
  };
  return (
    <button
      className={main ? "small settings-file-copy settings-file-copy-main" : "small settings-file-copy"}
      onClick={(e) => void copy(e.currentTarget.ownerDocument)}
    >
      {copied ? <MdCheckCircle size={14} aria-hidden="true" /> : <MdContentCopy size={14} aria-hidden="true" />}
      {copied ? t("settingsFileCopied") : label}
    </button>
  );
}

/** Text to paste somewhere, shown whole (it wraps) so it can be read before it is used, with its copy button.
 * `lines`: a text of several lines and paragraphs, kept as written and selectable in part */
export function CodeBlock({ text, label, main = false, lines = false }: { text: string; label: string; main?: boolean; lines?: boolean }) {
  return (
    <div className={lines ? "settings-file-code settings-code-lines" : "settings-file-code"}>
      <code>{text}</code>
      <CopyButton text={text} label={label} main={main} />
    </div>
  );
}
