import { useEffect, useRef } from "react";
import { MdCheckCircle, MdClose, MdContentCopy } from "react-icons/md";
import { t } from "@/lib/i18n";
import { copyText } from "@/lib/clipboard";
import { SETTINGS_COPIED_MS } from "@/lib/copy-status";
import { useCopyStatus } from "../use-copy-status";
import type { RootKind } from "@/lib/settings-store";
import { WATCHED_AGENTS } from "@/lib/agents";
import { THIS_APP } from "@/lib/this-app";

interface RootChoice {
  kind: RootKind;
  label: string;
  path: string;
  shortcut: string;
}

// One choice per agent, with its standard folder. The app runs on macOS only, so the shortcut of the macOS folder
// picker (Go to Folder) is fixed
const ROOT_CHOICES: RootChoice[] = WATCHED_AGENTS.map((agent) => ({
  kind: agent.kind,
  label: agent.label,
  path: `~/${agent.home}`,
  shortcut: "Cmd+Shift+G",
}));

export function RootAddDialog({
  onClose,
  onChoose,
}: {
  onClose: () => void;
  onChoose: (kind: RootKind) => void;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [copiedKind, showCopied] = useCopyStatus<RootKind>();

  useEffect(() => {
    const doc = overlayRef.current?.ownerDocument ?? document;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    doc.addEventListener("keydown", onKeyDown);
    return () => doc.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const copyPath = async (choice: RootChoice) => {
    if (!(await copyText(choice.path, overlayRef.current?.ownerDocument)))
      return console.warn("[tomarigi] failed to copy the path to the clipboard");
    showCopied(choice.kind, SETTINGS_COPIED_MS);
  };

  return (
    <div
      className="root-add-overlay"
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="root-add-dialog-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="root-add-dialog">
        <div className="root-add-dialog-header">
          <h2 id="root-add-dialog-title">{t("setupIntro")}</h2>
          <button
            className="small"
            onClick={onClose}
            aria-label={t("closeButtonAria")}
            title={t("closeButtonAria")}
          >
            <MdClose size={16} />
          </button>
        </div>
        <div className="root-add-choices">
          {/* For people who moved an agent's folder with an environment variable (docs/design/watched-folders.md "Watched folders") */}
          <p className="root-add-hint root-add-moved">{t("setupMovedFolderHint")}</p>
          {ROOT_CHOICES.map((choice, index) => {
            const pick = (
              <button key="pick" autoFocus={index === 0} onClick={() => onChoose(choice.kind)}>
                ＋ {choice.label}
              </button>
            );
            const hint = (
              <span key="hint" className="root-add-hint">
                {t("setupPickPrefix")}
                <kbd>{choice.shortcut}</kbd>
                {t("setupPickMiddle")}
                <button
                  type="button"
                  className="root-path-copy"
                  onClick={() => void copyPath(choice)}
                  aria-label={`${t("copyPathButton")}: ${choice.path}`}
                  title={`${t("copyPathButton")}: ${choice.path}`}
                >
                  <code>{choice.path}</code>
                  {copiedKind === choice.kind ? (
                    <MdCheckCircle size={16} aria-hidden="true" />
                  ) : (
                    <MdContentCopy size={16} aria-hidden="true" />
                  )}
                </button>
                {t("setupPickSuffix")}
              </span>
            );
            // In Hatobumi the path to copy comes before the button that covers it with the picker
            return (
              <div key={choice.kind} className="root-add-choice">
                {THIS_APP === "hatobumi" ? [hint, pick] : [pick, hint]}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
