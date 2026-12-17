// The text to paste into a ChatGPT dot's instructions, under the watched folders on macOS, the only place dots are read
// (docs/design/chatgpt-dots.md "The dot's status file")
import { t, uiLanguage } from "@/lib/i18n";
import { dotStatusPasteText } from "@/lib/dot-status-paste-text";
import { CodeBlock } from "./copy-button";
import { Phrase } from "../phrase";

export function DotStatusSettings() {
  return (
    <section className="dot-status-settings">
      <h3>{t("dotStatusHeading")}</h3>
      <p className="settings-note">
        <Phrase text={t("dotStatusAbout")} />
      </p>
      <CodeBlock text={dotStatusPasteText(uiLanguage())} label={t("dotStatusCopy")} main lines />
      <p className="settings-note">
        <Phrase text={t("dotStatusPrivacy")} />
      </p>
    </section>
  );
}
