// A text in a box with a button that copies it: the settings file's path and instruction, the reports section's text to
// paste (R19), and the request to try, in the settings and in the report window with no report
import type { ClipboardEvent, ReactNode } from "react";
import { MdCheckCircle, MdContentCopy } from "react-icons/md";
import { t } from "@/lib/i18n";
import { copyText } from "@/lib/clipboard";
import { reportCopy, type ReportCopy } from "@/lib/copy-status";
import { NO_BREAK_SPACE, PHRASE_BREAK } from "@/lib/phrase-break";
import { Phrase } from "../phrase";
import { useCopyStatus } from "../use-copy-status";
import "../styles/copy-button.css";

/** The box drawn by `children` around the button. A copy that failed is said under the box, so the box looks the same and
 * its text can be selected and copied by hand */
export function CopyBox({
  text,
  label,
  main = false,
  children,
}: {
  text: string;
  label: string;
  main?: boolean;
  children: (button: ReactNode) => ReactNode;
}) {
  const [said, show] = useCopyStatus<ReportCopy>();
  const copy = async (doc: Document) => show(...reportCopy(await copyText(text, doc)));
  const copied = said === "copied";
  return (
    <>
      {children(
        <button
          type="button"
          className={main ? "small settings-file-copy settings-file-copy-main" : "small settings-file-copy"}
          onClick={(e) => void copy(e.currentTarget.ownerDocument)}
        >
          <span className="copy-says">
            <span className={copied ? "unsaid" : undefined}>
              <MdContentCopy size={14} aria-hidden="true" />
              {label}
            </span>
            <span className={copied ? undefined : "unsaid"}>
              <MdCheckCircle size={14} aria-hidden="true" />
              {t("settingsFileCopied")}
            </span>
          </span>
        </button>,
      )}
      <p className="copy-failed" role="status">
        {said === "failed" && t("reportBoxCopyFailed")}
      </p>
    </>
  );
}

/** Text to paste somewhere, shown whole (it wraps) so it can be read before it is used, with its copy button.
 * `lines`: a text of several lines and paragraphs, kept as written and selectable in part */
export function CodeBlock({ text, label, main, lines = false }: { text: string; label: string; main?: boolean; lines?: boolean }) {
  return (
    <CopyBox text={text} label={label} main={main}>
      {(button) => (
        <div className={lines ? "settings-file-code settings-code-lines" : "settings-file-code"}>
          <code>{text}</code>
          {button}
        </div>
      )}
    </CopyBox>
  );
}

// Selected and copied by hand, without the characters that `Phrase` draws it with
function copyAsWritten(e: ClipboardEvent) {
  const selected = e.currentTarget.ownerDocument.getSelection()?.toString();
  if (!selected) return;
  e.clipboardData.setData("text/plain", selected.replaceAll(PHRASE_BREAK, "").replaceAll(NO_BREAK_SPACE, " "));
  e.preventDefault();
}

/** What to say to an agent */
export function CopyRequest({ text }: { text: string }) {
  return (
    <CopyBox text={text} label={t("reportBoxCopy")}>
      {(button) => (
        <div className="copy-request">
          <span className="copy-request-words" onCopy={copyAsWritten}>
            <Phrase text={text} />
          </span>
          {button}
        </div>
      )}
    </CopyBox>
  );
}
