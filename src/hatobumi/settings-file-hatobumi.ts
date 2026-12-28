// Hatobumi's settings file: the keys every app has and no others (docs/design/reports-app.md "The settings file without a
// window mode"). The same ones are in src-tauri/src/settings_hatobumi.rs
import { SHARED_CHECKS, type ApplyDeps } from "@/lib/settings-file";
import { SHARED_SETTINGS } from "@/lib/settings-file-fields";
import type { SettingsFileApp } from "@/perch/use-settings-file";

export const HATOBUMI_SETTINGS = SHARED_SETTINGS;

export const HATOBUMI_FILE: SettingsFileApp<ApplyDeps> = {
  checks: SHARED_CHECKS,
  deps: async (shared) => shared,
  earlierValues: async () => ({}),
};
