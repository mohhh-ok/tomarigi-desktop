// Hatobumi's settings window (docs/design/reports-app.md "Settings"), opened by itself on "Reports" at the first launch
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { WATCHED_AGENTS } from "@/lib/agents";
import { t } from "@/lib/i18n";
import { NativeDirectoryHandle } from "@/lib/native-fs";
import { THIS_APP } from "@/lib/this-app";
import { Phrase } from "@/perch/phrase";
import { ReadoutSettings } from "@/perch/settings/readout-settings";
import { SettingsFileSettings } from "@/perch/settings/settings-file-settings";
import { UpdateSettings } from "@/perch/settings/update-settings";
import { useWatchedFolders } from "@/perch/settings/watched-folders";
import { SettingsFrame, useSettingsSection } from "@/perch/settings-frame";
import { useSettingsRuntime } from "@/perch/settings-runtime";
import { sectionStore } from "@/perch/settings-sections";
import { useReadoutSettings } from "@/perch/use-readout-settings";
import { useRoots, type RootsSource } from "@/perch/use-roots";
import { useUpdates } from "@/perch/use-updates";
import { ReportsSection } from "./reports-section";

const SECTIONS = sectionStore(
  {
    reports: "reportsSettingsHeading",
    readAloud: "readAloudHeading",
    folders: "rootsHeading",
    settingsFile: "settingsFileHeading",
    updates: "updatesHeading",
  },
  "reports",
);

const params = new URLSearchParams(location.search);
const mock = params.has("mock");

const FOLDERS: RootsSource = mock
  ? {
      usesRoots: false,
      displayRoots: WATCHED_AGENTS.map(({ kind, label, home }) => {
        const path = `/Users/you/${home}`;
        return { id: kind, kind, label, path, builtin: true, handle: new NativeDirectoryHandle(path) };
      }),
    }
  : { usesRoots: true };

export function SettingsApp() {
  const [section, setSection] = useSettingsSection(SECTIONS, THIS_APP);
  const readout = useReadoutSettings(false);
  const rootsApi = useRoots(FOLDERS);
  const updates = useUpdates();
  const runtime = useSettingsRuntime();
  const folders = useWatchedFolders(
    rootsApi,
    runtime.brokenIds,
    params.get("dialog") === "add-folder",
    <p className="settings-note folders-about">
      <Phrase text={t("foldersAbout", t("reportsSettingsHeading"))} />
    </p>,
  );

  useEffect(() => {
    void rootsApi.loadAll();
    void readout.loadReadout();
  }, []);

  const content = (() => {
    switch (section) {
      case "reports":
        return <ReportsSection mock={mock ? (params.get("mockSkills") ?? "") : null} mockNoIcon={params.get("mockIcon") === "none"} />;
      case "readAloud":
        return (
          <section className="sound-settings">
            <h2>{t("readAloudHeading")}</h2>
            <p className="settings-note read-aloud-about">
              <Phrase text={t("readAloudAbout")} />
            </p>
            <div className="voice-controls">
              <ReadoutSettings readout={readout} />
            </div>
          </section>
        );
      case "folders":
        return folders.rows;
      case "settingsFile":
        return <SettingsFileSettings recent={runtime.settingsFile} />;
      case "updates":
        return <UpdateSettings status={updates.status} version={updates.version} onCheck={updates.check} onInstall={updates.install} />;
      case null:
        return null;
    }
  })();

  return (
    <SettingsFrame
      store={SECTIONS}
      section={section}
      onSection={setSection}
      dialog={folders.dialog}
      navFoot={
        <button type="button" className="settings-nav-item settings-nav-quit" onClick={() => void invoke("quit").catch(() => {})}>
          {t("quitApp")}
        </button>
      }
    >
      {content}
    </SettingsFrame>
  );
}
