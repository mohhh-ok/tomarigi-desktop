// A button that copies a text and says for a moment whether it did: the settings file's paths and instruction, the
// reports section's text to paste (R19), and the request to try, in the settings and in the report window with no report
import { MdCheckCircle, MdContentCopy } from "react-icons/md";
import { t } from "@/lib/i18n";
import { copyText } from "@/lib/clipboard";
import { reportCopy, type ReportCopy } from "@/lib/copy-status";
import { useCopyStatus } from "../use-copy-status";

export function CopyButton({ text, label, main = false }: { text: string; label: string; main?: boolean }) {
  const [copied, showCopied] = useCopyStatus<ReportCopy>();
  const copy = async (doc: Document) => showCopied(...reportCopy(await copyText(text, doc)));
  return (
    <button
      className={main ? "small settings-file-copy settings-file-copy-main" : "small settings-file-copy"}
      onClick={(e) => void copy(e.currentTarget.ownerDocument)}
    >
      {copied === "copied" ? <MdCheckCircle size={14} aria-hidden="true" /> : <MdContentCopy size={14} aria-hidden="true" />}
      <span role="status">{copied === "copied" ? t("settingsFileCopied") : copied === "failed" ? t("reportBoxCopyFailed") : label}</span>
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
