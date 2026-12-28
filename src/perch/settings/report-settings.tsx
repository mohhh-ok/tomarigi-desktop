// "Reports" on the settings screen (docs/design/reports.md "Registering the skill (RB2, RB8, RB10, RB11)"): what reports
// are, one row per agent folder with the report skill's state and one button, and deleting the sent attachments now.
// Rust makes the rows and names them by id, so the page never sends a path
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t, uiLanguage } from "@/lib/i18n";
import { pasteLanguage } from "@/lib/report-paste-text";
import { claudeLine, codexHook } from "@/lib/report-paste-lines";
import { isWindowsPath } from "@/lib/paths";
import { CodeBlock } from "./copy-button";
import { REPORT_AGENT_NAMES } from "@/lib/agent-names";
import { Phrase } from "../phrase";
import { REVEAL } from "./reveal";
import { MdFolderOpen } from "react-icons/md";
import { KEY_REPORTS_AUTO_OPEN, loadReportsAutoOpen, saveReportsAutoOpen } from "@/lib/report-auto-open";
import { onSettingsChanged } from "@/lib/settings-sync";

/** Shows what is at the place in the file manager, so the user can move it aside (the browser mock: nothing) */
const reveal = (path: string) => {
  if (path) void import("@tauri-apps/plugin-opener").then((m) => m.revealItemInDir(path)).catch(() => {});
};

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

const MOCK_HOME = "/Users/you";

/** The browser mock's rows: `?mockSkills=<claude state>,<codex state>[,<state of a second Claude Code root>]`, `none`
 * for an agent not installed */
export function mockSkillRows(param: string | null): SkillRow[] {
  const [claude = "missing", codex = "missing", claude2] = (param ?? "").split(",").filter(Boolean);
  const row = (agent: SkillRow["agent"], id: string, folder: string, skills: string, state: string): SkillRow => ({
    id,
    agent,
    folder,
    installed: state !== "none",
    state: (state === "none" ? "missing" : state) as SkillStateName,
    app: state === "other-app" ? "Hatobumi" : null,
    path: `${skills}/tomarigi-report`,
    absolute: `${skills.replace(/^~/, MOCK_HOME)}/tomarigi-report`,
  });
  return [
    row("claude", "claude:~/.claude", "~/.claude", "~/.claude/skills", claude),
    ...(claude2 ? [row("claude", "claude:~/.claude2", "~/.claude2", "~/.claude2/skills", claude2)] : []),
    row("codex", "codex", "~/.codex", "~/.agents/skills", codex),
  ];
}

/** What each listed agent folder gets to paste and where (R27): Claude Code an `@` line at the end of
 * `<root>/CLAUDE.md`, Codex a SessionStart hook at the end of `~/.codex/config.toml`; from the rows Rust made, so a
 * watched second root of Claude Code is listed too, each naming its own skill folder */
export function pasteLines(rows: SkillRow[], lang: string): { id: string; agent: SkillRow["agent"]; folder: string; text: string; file: string; installed: boolean; registered: boolean; button: RegisterButton | null }[] {
  const l = pasteLanguage(lang);
  return rows.map((r) => {
    const [text, fileName] = r.agent === "codex"
      ? [codexHook(r.absolute, l, isWindowsPath(r.absolute)), "config.toml"]
      : [claudeLine(r.absolute, l), "CLAUDE.md"];
    return { id: r.id, agent: r.agent, folder: r.folder, installed: r.installed, registered: isRegistered(r), button: registerButton(r), text, file: `${r.folder}/${fileName}` };
  });
}

type RegisterButton = "reportsSkillRegister" | "reportsSkillReplace" | "reportsSkillReceive";

/** This build's skill is on for the row: it has Turn off, and its line to paste shows */
function isRegistered(row: SkillRow): boolean {
  return row.installed && row.state === "ours";
}

/** The button that turns the row's skill on, named by the row and by the note in place of its line to paste (R27);
 * none where it is on already, the agent isn't installed, or something not Tomarigi's is at the place */
export function registerButton(row: SkillRow): RegisterButton | null {
  if (!row.installed || isRegistered(row) || row.state === "foreign") return null;
  if (row.state === "other-app") return "reportsSkillReceive";
  return row.state.startsWith("other-") ? "reportsSkillReplace" : "reportsSkillRegister";
}

function RegisterButtonOf({ row, onPress }: { row: SkillRow; onPress: () => void }) {
  const button = registerButton(row);
  if (!button) return null;
  return (
    <button className="small report-skill-button report-skill-register" onClick={onPress}>
      {t(button)}
    </button>
  );
}

/** The lines to paste into the agents' files, with where each goes (R19, R27) */
function PasteLines({ rows }: { rows: SkillRow[] }) {
  const items = pasteLines(rows, uiLanguage());
  const cjk = /^(ja|zh)/i.test(uiLanguage());
  return (
    <div className="report-paste">
      <h3>{t("reportsPasteLinesHeading")}</h3>
      <p className="settings-note">
        <Phrase text={t("reportsPasteLinesAbout")} />
      </p>
      {items.map((p) => (
        <div key={p.id} className={p.installed ? "report-paste-item" : "report-paste-item dimmed"} data-agent={p.agent}>
          <p className="report-paste-for">
            <span className="report-paste-agent">
              {REPORT_AGENT_NAMES[p.agent]}
              {cjk ? `（${p.folder}）` : ` (${p.folder})`}
            </span>
            {!p.installed && <span className="report-paste-missing">{t("reportsSkillNotInstalled")}</span>}
          </p>
          {p.registered ? (
            <>
              <p className="settings-note report-paste-where">
                {t("reportsPasteLinesWhere")} <code className="report-paste-path">{p.file}</code>
              </p>
              <CodeBlock text={p.text} label={t("reportsPasteCopy")} main lines={p.agent === "codex"} />
              {p.agent === "codex" && (
                <p className="settings-note">
                  <Phrase text={t("reportsPasteCodexReview")} />
                </p>
              )}
            </>
          ) : (
            // A released app puts the skill there only on Turn on (RB2): a line pasted before points at nothing. With
            // no button to name, the heading (not installed) or the row above (something else there) says what to do
            p.button && (
              <p className="settings-note report-paste-needs-register">
                <Phrase
                  text={
                    p.button === "reportsSkillReceive"
                      ? t("reportsPasteNeedsReceive", [REPORT_AGENT_NAMES[p.agent], t(p.button)])
                      : t("reportsPasteNeedsRegister", t(p.button))
                  }
                />
              </p>
            )
          )}
        </div>
      ))}
      <p className="settings-note">
        <Phrase text={t("reportsPasteOld")} />
      </p>
      <p className="settings-note">
        <Phrase text={t("reportsPasteOff")} />
      </p>
    </div>
  );
}

/** `takenFrom`: the other app that got the row's reports until the button was pressed here. `bothApps`: another row or
 * a press has shown that the other app is on this computer, so "Ready" wouldn't say which of the two gets the reports */
function stateText(row: SkillRow, justRegistered: boolean, takenFrom: string | undefined, bothApps: boolean): string {
  if (!row.installed) return t("reportsSkillNotInstalled");
  switch (row.state) {
    case "missing":
      return t("reportsSkillMissing");
    case "ours":
      if (takenFrom !== undefined) return t("reportsSkillJustReceived", takenFrom);
      if (justRegistered) return t("reportsSkillJustRegistered");
      return t(bothApps ? "reportsSkillComesHere" : "reportsSkillOurs");
    case "other-app":
      return t("reportsSkillOtherApp", [row.app ?? "", t("reportsSkillReceive")]);
    // A development copy reads the same: either way another Tomarigi gets the reports
    case "other-build":
    case "other-checkout":
      return t("reportsSkillOtherBuild");
    case "broken":
      return t("reportsSkillBroken");
    case "foreign":
      return t("reportsSkillForeign");
  }
}

/** Where the button goes beside a long state line (settings.css) */
function rowLayout(row: SkillRow): string {
  if (!row.installed) return "";
  if (row.state === "foreign") return "stacked";
  return row.state === "other-app" ? "receive" : "";
}

/** The state line's color: registered, something to look at (left as it is, or no longer working), or plain */
function stateTone(row: SkillRow): string {
  if (!row.installed) return "";
  if (isRegistered(row)) return "on";
  return row.state === "foreign" || row.state === "broken" ? "warn" : "";
}

export function ReportSettings({ mock }: { mock: string | null }) {
  const [rows, setRows] = useState<SkillRow[] | null>(null);
  const [justRegistered, setJustRegistered] = useState<Set<string>>(new Set());
  // The other app's name, by the row taken from it
  const [taken, setTaken] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [cleared, setCleared] = useState<number | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);

  useEffect(() => {
    const load = () => void loadReportsAutoOpen().then(setAutoOpen, () => {});
    load();
    return onSettingsChanged([KEY_REPORTS_AUTO_OPEN], load);
  }, []);

  const toggleAutoOpen = (on: boolean) => {
    setAutoOpen(on);
    void saveReportsAutoOpen(on);
  };

  useEffect(() => {
    // Outside the app (the browser mock) rows from the URL, so each state can be looked at
    if (mock !== null) {
      setRows(mockSkillRows(mock));
      return;
    }
    // Read again when the user comes back to the window: what is at the place may have been moved meanwhile
    const load = () => void invoke<SkillRow[]>("reports_skill_state").then(setRows, () => {});
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [mock]);

  const set = async (row: SkillRow, on: boolean) => {
    setFailed(null);
    try {
      setRows(await invoke<SkillRow[]>("reports_skill_set", { id: row.id, on }));
    } catch {
      if (mock !== null) {
        setRows((rs) => rs?.map((r) => (r.id === row.id ? { ...r, state: on ? "ours" : "missing" } : r)) ?? null);
      } else {
        setFailed(row.id);
        return;
      }
    }
    setTaken(({ [row.id]: _, ...rest }) => (on && row.state === "other-app" ? { ...rest, [row.id]: row.app ?? "" } : rest));
    setJustRegistered((s) => {
      const next = new Set(s);
      if (on) next.add(row.id);
      else next.delete(row.id);
      return next;
    });
  };

  const receiving = rows?.some((r) => r.installed && r.state === "other-app") ?? false;
  const bothApps = receiving || Object.keys(taken).length > 0;

  const clear = async () => {
    try {
      setCleared(await invoke<number>("reports_attachments_clear"));
    } catch {
      // The browser mock: as if two reports' files were deleted, so the result can be looked at
      setCleared(mock !== null ? 2 : 0);
    }
  };


  return (
    <section className="report-settings">
      <h2>{t("reportsSettingsHeading")}</h2>
      <p className="settings-note">
        <Phrase text={t("reportsSettingsAbout")} />
      </p>
      <p className="settings-note">
        <Phrase text={t(receiving ? "reportsSettingsReceiveHint" : "reportsSettingsRegisterHint")} />
      </p>
      {rows && (
        <ul className="root-list report-skill-list">
          {rows.map((row) => (
            <li key={row.id} className={`root-row report-skill-row ${rowLayout(row)}`}>
              <span className="root-label">
                {REPORT_AGENT_NAMES[row.agent]}
                <span className="root-path" title={row.path}>{row.path}</span>
                <Phrase className={`report-skill-state ${stateTone(row)}`} text={stateText(row, justRegistered.has(row.id), taken[row.id], bothApps)} />
                {failed === row.id && <span className="report-skill-failed">{t("reportsSkillFailed")}</span>}
              </span>
              {isRegistered(row) && (
                <button className="small report-skill-button" onClick={() => void set(row, false)}>
                  {t("reportsSkillUnregister")}
                </button>
              )}
              <RegisterButtonOf row={row} onPress={() => void set(row, true)} />
              {row.installed && row.state === "foreign" && (
                <button className="small report-skill-button" onClick={() => reveal(row.absolute)}>
                  <MdFolderOpen size={14} aria-hidden="true" />
                  {t(REVEAL)}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="settings-note">
        <Phrase text={t("reportsSettingsHowToAsk")} />
      </p>
      {rows && <PasteLines rows={rows} />}
      <div className="report-auto-open">
        <label className="voice-enable-row report-auto-open-row">
          <input type="checkbox" checked={autoOpen} onChange={(e) => toggleAutoOpen(e.target.checked)} />
          {t("reportsAutoOpenLabel")}
        </label>
        <p className="settings-subrow settings-note">
          <Phrase text={t("reportsAutoOpenNote")} />
        </p>
      </div>
      <h3>{t("reportsAttachmentsHeading")}</h3>
      <p className="settings-note">
        <Phrase text={t("reportsAttachmentsKept")} />
      </p>
      <div className="report-attachments-clear">
        <button className="small" onClick={() => void clear()}>
          {t("reportsAttachmentsClear")}
        </button>
        {cleared !== null && (
          <span className="settings-note report-cleared" role="status">
            {cleared > 0 ? t("reportsAttachmentsCleared", String(cleared)) : t("reportsAttachmentsNone")}
          </span>
        )}
      </div>
    </section>
  );
}
