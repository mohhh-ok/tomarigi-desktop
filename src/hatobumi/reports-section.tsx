// "Reports" in Hatobumi's settings, which is also its first launch (docs/design/reports-app.md "Settings"): three steps to a
// first report, the switches, and what to do when none comes
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { hostPlatform } from "@/lib/host-platform";
import { t, uiLanguage } from "@/lib/i18n";
import { registerButton } from "@/lib/report-skill";
import { AttachmentsClear, AutoOpenSwitch, PasteLines, SkillRowList, useSkillRows } from "@/perch/report-setup";
import { Phrase } from "@/perch/phrase";
import { CopyButton } from "@/perch/settings/copy-button";

/** The other app, whose name the skill and the editor extension have. A message can't hold it: there it becomes this
 * app's (scripts/gen-locales.mjs) */
const OTHER_APP = "Tomarigi";

const REPO = "https://github.com/mohhh-ok/tomarigi-desktop";
const extensionGuide = () =>
  uiLanguage().startsWith("ja")
    ? `${REPO}/blob/main/README.ja.md#${encodeURIComponent("ターミナルのペインへ飛ぶ")}`
    : `${REPO}#jumping-to-the-terminal-pane`;

const isMac = hostPlatform(navigator) === "mac";

function Note({ text }: { text: string }) {
  return (
    <p className="settings-note">
      <Phrase text={text} />
    </p>
  );
}

/** What the system has (hatobumi/login.rs), asked again when the user comes back from its settings */
function LoginStart({ mock }: { mock: boolean }) {
  // null: this build doesn't offer it
  const [on, setOn] = useState<boolean | null>(mock ? false : null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (mock) return;
    const load = () => void invoke<boolean | null>("login_start").then(setOn, () => {});
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [mock]);
  if (on === null) return null;
  const set = async (next: boolean) => {
    setFailed(false);
    if (mock) return setOn(next);
    try {
      setOn(await invoke<boolean>("login_start_set", { on: next }));
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="setup-switch">
      <label className="voice-enable-row">
        <input type="checkbox" checked={on} onChange={(e) => void set(e.target.checked)} />
        {t("loginStartLabel")}
      </label>
      <div className="setup-switch-notes">
        <Note text={t("loginStartNote")} />
        {isMac && on && <Note text={t("loginStartMac")} />}
        {failed && (
          <span className="report-skill-failed" role="status">
            {t("reportsSkillFailed")}
          </span>
        )}
      </div>
    </div>
  );
}

/** `mock`: the browser mock's agents (report-setup.tsx mockSkillRows); null in the app. `mockNoIcon`: as on a desktop
 * without a place for the icon */
export function ReportsSection({ mock, mockNoIcon }: { mock: string | null; mockNoIcon: boolean }) {
  const skill = useSkillRows(mock);
  const [iconShows, setIconShows] = useState(!mockNoIcon);
  useEffect(() => {
    if (mock === null) void invoke<boolean | null>("icon_shows").then((shows) => setIconShows(shows !== false), () => {});
  }, [mock]);
  // As the rows under it name it
  const button = skill.rows?.map((r) => registerButton(r, skill.otherApp)).find((b) => b !== null) ?? "reportsSkillRegister";
  const noAgent = skill.rows !== null && skill.rows.every((r) => !r.installed);

  return (
    <section className="report-settings report-setup">
      <h2>{t("reportSetupHeading")}</h2>
      <Note text={t("reportSetupAbout")} />
      {iconShows && <Note text={t(isMac ? "reportSetupIconMac" : "reportSetupIconTray")} />}
      <ol className="setup-steps">
        <li>
          <h3>
            <Phrase text={noAgent ? t("reportSetupInstall") : t("reportSetupTurnOn", t(button))} />
          </h3>
          {/* The rows are read again when the user comes back to the window (useSkillRows) */}
          <Note text={noAgent ? t("reportSetupInstallNote", t(button)) : t("reportSetupSkill", OTHER_APP)} />
          <SkillRowList skill={skill} place={(path) => t("reportSetupPlace", path)} tellsOff />
        </li>
        <li>
          <h3>
            <Phrase text={t("reportSetupSession")} />
          </h3>
        </li>
        <li>
          <h3>
            <Phrase text={t("reportSetupTry")} />
          </h3>
          <div className="setup-request">
            <span>
              <Phrase text={t("reportEmptyRequest")} />
            </span>
            <CopyButton text={t("reportEmptyRequest")} label={t("reportBoxCopy")} />
          </div>
          <Note text={t("reportSetupDone")} />
        </li>
      </ol>
      <div className="setup-block">
        <AutoOpenSwitch>
          <div className="setup-switch-notes">
            <Note text={t("reportsAutoOpenNote")} />
            <Note text={t(iconShows ? "reportsAutoOpenOff" : "reportsAutoOpenOffNoIcon")} />
          </div>
        </AutoOpenSwitch>
        <LoginStart mock={mock !== null} />
      </div>
      <details className="setup-block">
        <summary>{t("reportSetupNotComing")}</summary>
        {skill.rows && <PasteLines rows={skill.rows} otherApp={skill.otherApp} />}
      </details>
      <AttachmentsClear mock={mock !== null} />
      <div className="setup-block">
        <p className="settings-note">
          <a
            href={extensionGuide()}
            onClick={(e) => {
              e.preventDefault();
              void import("@tauri-apps/plugin-opener").then((m) => m.openUrl(extensionGuide())).catch(() => {});
            }}
          >
            <Phrase text={t("reportSetupExtension")} />
          </a>
        </p>
        <Note text={t("reportSetupExtensionName", OTHER_APP)} />
        {isMac && <Note text={t("reportSetupMacAsks")} />}
      </div>
    </section>
  );
}
