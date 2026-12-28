import { useEffect, useRef, type ReactNode } from "react";
import { MdClose } from "react-icons/md";
import { WATCHED_AGENTS } from "@/lib/agents";
import { hostPlatform } from "@/lib/host-platform";
import { t } from "@/lib/i18n";
import { MESSAGE_MARK, splitAround } from "@/lib/message-mark";
import type { RootKind } from "@/lib/settings-store";
import { Phrase } from "../phrase";

// The folder picker of macOS hides these folders and takes a path only through Go to Folder
const TYPES_PATH = hostPlatform(navigator) === "mac";

function Around({ text, children }: { text: string; children: ReactNode }) {
  const { before, after } = splitAround(text, MESSAGE_MARK);
  return (
    <>
      {before && <Phrase text={before} />}
      {children}
      {after && <Phrase text={after} />}
    </>
  );
}

/** `noneYet`: no folder is listed, so everyone has to pick one; otherwise only those who moved an agent's place do */
export function RootAddDialog({
  noneYet,
  onClose,
  onChoose,
}: {
  noneYet: boolean;
  onClose: () => void;
  onChoose: (kind: RootKind) => void;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const doc = overlayRef.current?.ownerDocument ?? document;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    doc.addEventListener("keydown", onKeyDown);
    return () => doc.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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
          <h2 id="root-add-dialog-title">{t(noneYet ? "setupIntro" : "setupAddMoved")}</h2>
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
          <p className="root-add-hint root-add-moved">
            <Phrase text={t(noneYet ? "setupMovedFolderHint" : "setupMovedWith")} />
          </p>
          {WATCHED_AGENTS.map((agent, index) => (
            <ol key={agent.kind} className="root-add-choice root-add-hint">
              <li>
                <Around text={t("setupAddPress", MESSAGE_MARK)}>
                  <button autoFocus={index === 0} onClick={() => onChoose(agent.kind)}>
                    ＋ {agent.label}
                  </button>
                </Around>
              </li>
              <li>
                <Around text={t(TYPES_PATH ? "setupAddGoTo" : "setupAddPick", MESSAGE_MARK)}>
                  <code>{agent.home.split("/").at(-1)}</code>
                </Around>
              </li>
            </ol>
          ))}
        </div>
      </div>
    </div>
  );
}
