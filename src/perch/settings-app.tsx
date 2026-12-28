// The settings window's page (docs/design/settings-window.md "Settings window"): sections listed on the left, the chosen one on the
// right. It shows and saves the settings; the floating window runs what they drive and follows each save
// (lib/settings-sync.ts). The cards are the ones the floating window used to show
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t } from "@/lib/i18n";
import { hostPlatform } from "@/lib/host-platform";
import { ConciergeSettings } from "./concierge-image-settings";
import type { PerchSource } from "./source";
import { SettingsFileSettings } from "./settings/settings-file-settings";
import { AiKeySettings } from "./settings/ai-key-settings";
import { iconSetRowsOf, IconSetSettings } from "./settings/icon-set-settings";
import { DotStatusSettings } from "./settings/dot-status-settings";
import { McpRemovedNote } from "./settings/mcp-removed-note";
import { SoundSettings } from "./settings/sound-settings";
import { ReportSettings } from "./settings/report-settings";
import { UpdateSettings } from "./settings/update-settings";
import { useWatchedFolders } from "./settings/watched-folders";
import { WindowModeSettings } from "./settings/window-mode-settings";
import { SettingsFrame, useSettingsSection } from "./settings-frame";
import { sectionStore } from "./settings-sections";
import { runningProjects, useSettingsRuntime, EMPTY_RUNTIME } from "./settings-runtime";
import { useRoots } from "./use-roots";
import { useSettings } from "./use-settings";
import { useUpdates } from "./use-updates";
import { useWindowMode } from "./window-mode";

const SECTIONS = sectionStore(
  {
    sound: "soundSettingsHeading",
    ai: "aiApiKeysHeading",
    reports: "reportsSettingsHeading",
    concierge: "conciergeName",
    folders: "rootsHeading",
    icons: "iconSetHeading",
    window: "windowModeHeading",
    settingsFile: "settingsFileHeading",
    updates: "updatesHeading",
  },
  "sound",
  // The MCP card
  { agent: "settingsFile" },
);

const isMac = hostPlatform(navigator) === "mac";

export default function SettingsApp({ source }: { source: PerchSource }) {
  const params = new URLSearchParams(location.search);
  const [section, setSection] = useSettingsSection(SECTIONS, "tomarigi");
  const settings = useSettings("settings");
  const rootsApi = useRoots(source);
  const [windowMode, setWindowMode] = useWindowMode(false);
  const updates = useUpdates();
  // Outside the app (the browser mock) the running projects come from one scan of the mock source
  const runtime = useSettingsRuntime(async () => {
    const { views } = await source.scan([]);
    return { ...EMPTY_RUNTIME, running: runningProjects(views) };
  });
  const folders = useWatchedFolders(rootsApi, runtime.brokenIds, params.get("dialog") === "add-folder");
  useSettingsShortcut();

  useEffect(() => {
    void rootsApi.loadAll();
    void settings.loadSettings();
    if (params.has("selftest")) void import("./settings-selftest").then((m) => m.runSettingsSelfTest());
  }, []);

  const content = (() => {
    switch (section) {
      case "sound":
        return (
          <section className="sound-settings">
            <h2>{t("soundSettingsHeading")}</h2>
            <SoundSettings
              muted={settings.muted}
              chirpVolume={settings.chirpVolume}
              readout={settings}
              onToggleMuted={settings.toggleMuted}
              onChirpVolume={settings.changeChirpVolume}
            />
          </section>
        );
      case "ai":
        return (
          <AiKeySettings
            open
            keySet={settings.aiKeySet}
            retiredKeys={settings.retiredKeys}
            storeAvailable={settings.keyStoreAvailable}
            localAi={settings.localAi}
            onSaveLocal={(config) => void settings.saveLocalAi(config)}
            onDeleteLocal={() => void settings.removeLocalAi()}
            selectedProvider={settings.aiProvider}
            testState={settings.aiKeyTestState}
            onSaveKey={settings.saveAiKey}
            onDeleteKey={(provider) => void settings.removeAiKey(provider)}
            onDeleteRetiredKey={(provider) => void settings.removeRetiredKey(provider)}
            onTest={(provider, localDraft) => void settings.runAiKeyTest(provider, localDraft)}
            onSelect={(provider) => void settings.selectAiProvider(provider)}
          />
        );
      case "reports":
        return <ReportSettings mock={params.has("mock") ? (params.get("mockSkills") ?? "") : null} />;
      case "concierge":
        return <ConciergeSettings look={settings.conciergeLook} onChange={settings.changeConciergeLook} />;
      case "folders":
        return (
          <>
          {folders.rows}
          {/* ChatGPT dots are read on macOS only */}
          {isMac && <DotStatusSettings />}
          </>
        );
      case "icons":
        return (
          <IconSetSettings
            rows={iconSetRowsOf(runtime.running, settings.iconSetAssignments)}
            assignments={settings.iconSetAssignments}
            onChange={settings.assignIconSet}
          />
        );
      case "window":
        return <WindowModeSettings mode={windowMode} onChange={setWindowMode} />;
      case "settingsFile":
        return (
          <SettingsFileSettings recent={runtime.settingsFile} note={<McpRemovedNote />} />
        );
      case "updates":
        return (
          <UpdateSettings
            status={updates.status}
            version={updates.version}
            onCheck={updates.check}
            onInstall={updates.install}
          />
        );
      case null:
        return null;
    }
  })();

  return (
    <SettingsFrame store={SECTIONS} section={section} onSection={setSection} dialog={folders.dialog}>
      {content}
    </SettingsFrame>
  );
}

/** Cmd+, (Ctrl+, elsewhere) opens the settings window from either page */
export function useSettingsShortcut(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((isMac ? e.metaKey : e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        void invoke("open_settings").catch(() => {});
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}
