// "Settings file" on the settings screen (docs/design/settings-file.md "Settings file", Detailed design (g)): where the file is, a
// button that shows it in the file manager, the instruction to paste into an AI agent, and what this launch took from
// the file. While it applies, the note that the MCP server was removed, with the command that unregisters it
import { MdClose, MdFolderOpen } from "react-icons/md";
import { t, type MessageName } from "@/lib/i18n";
import { hostPlatform, type HostPlatform } from "@/lib/host-platform";
import { CodeBlock, CopyButton } from "./copy-button";
import type { FileNoteLine } from "../use-settings-file";

export interface SettingsFilePaths {
  settings: string;
  settingsAbsolute: string;
  readme: string;
  log: string;
}

const REMOVE_COMMAND = "claude mcp remove --scope user tomarigi";
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** "Show in Finder" (Explorer, the file manager): shared with the reports section */
export const REVEAL: MessageName = ({
  mac: "settingsFileRevealMac",
  windows: "settingsFileRevealWindows",
  linux: "settingsFileRevealLinux",
  other: "settingsFileRevealLinux",
} as const satisfies Record<HostPlatform, MessageName>)[hostPlatform(navigator)];

export function SettingsFileSettings({
  paths,
  recent,
  mcpNote,
  onCloseMcpNote,
  onReveal,
}: {
  paths: SettingsFilePaths | null;
  recent: FileNoteLine[];
  mcpNote: boolean;
  onCloseMcpNote: () => void;
  onReveal: (path: string) => void;
}) {
  return (
    <section className="settings-file">
      <h2>{t("settingsFileHeading")}</h2>
      {mcpNote && (
        <div className="settings-file-mcp" role="status">
          <button className="settings-file-mcp-close" onClick={onCloseMcpNote} aria-label={t("settingsFileCloseNote")} title={t("settingsFileCloseNote")}>
            <MdClose size={16} />
          </button>
          <p className="settings-file-mcp-title">{t("settingsFileMcpRemoved")}</p>
          <p className="settings-note">{t("settingsFileMcpRemovedWhy")}</p>
          <p className="settings-note">{t("settingsFileMcpRemoveHint")}</p>
          <CodeBlock text={REMOVE_COMMAND} label={t("settingsFileCopyCommand")} />
          <p className="settings-note">{t("settingsFileMcpRemoveOther")}</p>
        </div>
      )}
      <p className="settings-note">{t("settingsFileDescription")}</p>
      {paths && (
        <>
          <div className="settings-file-path">
            <code>{paths.settings}</code>
            <div className="settings-file-path-actions">
              <CopyButton text={paths.settings} label={t("settingsFileCopyPath")} />
              <button className="small settings-file-copy" onClick={() => onReveal(paths.settingsAbsolute)}>
                <MdFolderOpen size={14} aria-hidden="true" />
                {t(REVEAL)}
              </button>
            </div>
          </div>
          <h3>{t("settingsFileAgentHeading")}</h3>
          <p className="settings-note">{t("settingsFileAgentHint")}</p>
          <CodeBlock text={t("settingsFileInstructions", paths.readme)} label={t("settingsFileCopyInstructions")} main />
        </>
      )}
      {recent.length > 0 && (
        <div className="settings-file-recent">
          <h3>{t("settingsFileRecentHeading")}</h3>
          <ul>
            {recent.map((c) => (
              <li key={c.id} className={c.problem ? "settings-file-problem" : undefined}>
                <span className="settings-file-time">{clock(c.at)}</span>
                <span>{c.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
