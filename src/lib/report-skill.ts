// The report skill's rows as the app makes them (report_skill.rs), and what turns one on (docs/design/reports.md
// "Registering the skill (RB2, RB8, RB10, RB11)")
import type { MessageName } from "./i18n";

export type SkillStateName = "missing" | "ours" | "other-app" | "other-build" | "other-checkout" | "broken" | "foreign";

export interface SkillRow {
  id: string;
  agent: "claude" | "codex";
  folder: string;
  installed: boolean;
  state: SkillStateName;
  /** With other-app: that app's name */
  app?: string | null;
  path: string;
  absolute: string;
}

/** The row that keeps reports from coming, as the report window is told it (`reports_not_ready`) */
export type NotReady = Pick<SkillRow, "installed" | "state" | "app">;

export type RegisterButton = "reportsSkillRegister" | "reportsSkillReplace" | "reportsSkillReceive";

/** This build's skill is on for the row: it has Turn off, and its line to paste shows */
export function isRegistered(row: Pick<SkillRow, "installed" | "state">): boolean {
  return row.installed && row.state === "ours";
}

/** The button that turns the row's skill on, named by the row and by the note in place of its line to paste (R27);
 * none where it is on already, the agent isn't installed, or something not Tomarigi's is at the place. `otherApp`: see
 * otherAppSeen (perch/settings/report-settings.tsx) */
export function registerButton(row: Pick<SkillRow, "installed" | "state">, otherApp?: string): RegisterButton | null {
  if (!row.installed || isRegistered(row) || row.state === "foreign") return null;
  if (row.state === "other-app" || (row.state === "missing" && otherApp !== undefined)) return "reportsSkillReceive";
  return row.state.startsWith("other-") ? "reportsSkillReplace" : "reportsSkillRegister";
}

/** What the window with no report says to do first; undefined where only the settings can say it (something not this
 * app's is at the skill's place) */
export function notReadyLine(row: NotReady): [key: MessageName, words: MessageName[], app?: string] | undefined {
  if (!row.installed) return ["reportNotReadyNoAgent", []];
  const button = registerButton(row);
  if (!button) return undefined;
  if (row.state === "other-app") return ["reportNotReadyElsewhere", ["reportsSettingsHeading", button], row.app ?? ""];
  return ["reportNotReadyTurnOn", ["reportsSettingsHeading", button]];
}
