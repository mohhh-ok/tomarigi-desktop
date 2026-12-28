// "Reports" on Tomarigi's settings screen: what reports are, and the parts both apps have (perch/report-setup.tsx)
import { t } from "@/lib/i18n";
import { Phrase } from "../phrase";
import { AttachmentsClear, AutoOpenSwitch, PasteLines, SkillRowList, useSkillRows } from "../report-setup";

export function ReportSettings({ mock }: { mock: string | null }) {
  const skill = useSkillRows(mock);
  return (
    <section className="report-settings">
      <h2>{t("reportsSettingsHeading")}</h2>
      <p className="settings-note">
        <Phrase text={t("reportsSettingsAbout")} />
      </p>
      <p className="settings-note">
        <Phrase text={t(skill.otherApp !== undefined ? "reportsSettingsReceiveHint" : "reportsSettingsRegisterHint")} />
      </p>
      <SkillRowList skill={skill} />
      <p className="settings-note">
        <Phrase text={t("reportsSettingsHowToAsk")} />
      </p>
      {skill.rows && <PasteLines rows={skill.rows} otherApp={skill.otherApp} />}
      <AutoOpenSwitch>
        <p className="settings-subrow settings-note">
          <Phrase text={t("reportsAutoOpenNote")} />
        </p>
      </AutoOpenSwitch>
      <AttachmentsClear mock={mock !== null} />
    </section>
  );
}
