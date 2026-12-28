// "Settings file" on the settings screen (docs/design/settings-file.md "Settings file", Detailed design (g)): where the file is, a
// button that shows it in the file manager, the instruction to paste into an AI agent, and what this launch took from
// the file
import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { MdFolderOpen } from "react-icons/md";
import { t } from "@/lib/i18n";
import { THIS_APP } from "@/lib/this-app";
import { CodeBlock, CopyBox } from "./copy-button";
import { REVEAL } from "./reveal";
import type { FileNoteLine } from "../use-settings-file";

interface SettingsFilePaths {
  settings: string;
  settingsAbsolute: string;
  readme: string;
  log: string;
}

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export function SettingsFileSettings({
  recent,
  note,
}: {
  recent: FileNoteLine[];
  // Over the section's words
  note?: ReactNode;
}) {
  const [paths, setPaths] = useState<SettingsFilePaths | null>(null);
  useEffect(() => {
    // Outside the app (the browser mock) the everyday build's paths, so the section can be looked at
    void invoke<SettingsFilePaths | null>("settings_file_paths").then(setPaths, () =>
      setPaths({ settings: `~/.${THIS_APP}/settings.json`, settingsAbsolute: "", readme: `~/.${THIS_APP}/README.md`, log: "" }),
    );
  }, []);
  const onReveal = (path: string) =>
    void import("@tauri-apps/plugin-opener").then((m) => m.revealItemInDir(path)).catch(() => {});
  return (
    <section className="settings-file">
      <h2>{t("settingsFileHeading")}</h2>
      {note}
      <p className="settings-note">{t("settingsFileDescription")}</p>
      {paths && (
        <>
          <CopyBox text={paths.settings} label={t("settingsFileCopyPath")}>
            {(copy) => (
              <div className="settings-file-path">
                <code>{paths.settings}</code>
                <div className="settings-file-path-actions">
                  {copy}
                  <button className="small settings-file-copy" onClick={() => onReveal(paths.settingsAbsolute)}>
                    <MdFolderOpen size={14} aria-hidden="true" />
                    {t(REVEAL)}
                  </button>
                </div>
              </div>
            )}
          </CopyBox>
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
