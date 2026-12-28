// What of the settings file is Tomarigi's own (use-settings-file.ts)
import { invoke } from "@tauri-apps/api/core";
import { loadApiKeyStatus } from "@/lib/api-keys";
import { idbGet, kvPut } from "@/lib/kv";
import { TOMARIGI_CHECKS, type TomarigiDeps } from "@/lib/settings-fields-tomarigi";
import { DEFAULT_WINDOW_MODE } from "@/lib/window-mode";
import type { SettingsFileApp } from "./use-settings-file";

/** Whether the settings show the note that the MCP server was removed: "shown" until the user closes it */
export const KEY_MCP_REMOVED_NOTE = "mcpRemovedNote";

export const TOMARIGI_FILE: SettingsFileApp<TomarigiDeps> = {
  checks: TOMARIGI_CHECKS,
  deps: async (shared) => ({ ...shared, keySaved: await loadApiKeyStatus() }),
  async earlierValues() {
    const access = (await idbGet("agentAccess")) as { enabled?: unknown } | undefined;
    if (access?.enabled === true && (await idbGet(KEY_MCP_REMOVED_NOTE)) === undefined) {
      await kvPut(KEY_MCP_REMOVED_NOTE, "shown");
    }
    return { windowMode: await invoke<string>("get_window_mode").catch(() => DEFAULT_WINDOW_MODE) };
  },
};
