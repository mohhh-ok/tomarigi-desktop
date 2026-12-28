// The note that Tomarigi's MCP server was removed, with the command that unregisters it (docs/design/settings-file.md
// "Settings file"), until it is closed
import { useEffect, useState } from "react";
import { MdClose } from "react-icons/md";
import { t } from "@/lib/i18n";
import { kvGet, kvPut } from "@/lib/kv";
import { onSettingsChanged } from "@/lib/settings-sync";
import { KEY_MCP_REMOVED_NOTE } from "../settings-file-tomarigi";
import { CodeBlock } from "./copy-button";

const REMOVE_COMMAND = "claude mcp remove --scope user tomarigi";

export function McpRemovedNote() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const load = () => void kvGet(KEY_MCP_REMOVED_NOTE).then((v) => setShown(v === "shown"), () => {});
    load();
    return onSettingsChanged([KEY_MCP_REMOVED_NOTE], load);
  }, []);
  const close = () => {
    setShown(false);
    void kvPut(KEY_MCP_REMOVED_NOTE, "closed");
  };
  if (!shown) return null;
  return (
    <div className="settings-file-mcp" role="status">
      <button className="settings-file-mcp-close" onClick={close} aria-label={t("settingsFileCloseNote")} title={t("settingsFileCloseNote")}>
        <MdClose size={16} />
      </button>
      <p className="settings-file-mcp-title">{t("settingsFileMcpRemoved")}</p>
      <p className="settings-note">{t("settingsFileMcpRemovedWhy")}</p>
      <p className="settings-note">{t("settingsFileMcpRemoveHint")}</p>
      <CodeBlock text={REMOVE_COMMAND} label={t("settingsFileCopyCommand")} />
      <p className="settings-note">{t("settingsFileMcpRemoveOther")}</p>
    </div>
  );
}
