import type { MessageName } from "@/lib/i18n";
import { hostPlatform, type HostPlatform } from "@/lib/host-platform";

/** "Show in Finder" (Explorer, the file manager): shared by the settings file's section and the reports' */
export const REVEAL: MessageName = ({
  mac: "settingsFileRevealMac",
  windows: "settingsFileRevealWindows",
  linux: "settingsFileRevealLinux",
  other: "settingsFileRevealLinux",
} as const satisfies Record<HostPlatform, MessageName>)[hostPlatform(navigator)];
