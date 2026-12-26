// What the report window says and offers when the session can already be closed (docs/design/close-requests.md "Reports
// from a session that can already be closed", "The window")
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t, type MessageName } from "@/lib/i18n";
import type { ReportClosable } from "@/lib/reports";
import { Phrase } from "./phrase";

const SAYS: Record<ReportClosable, MessageName> = {
  checking: "reportClosable",
  ready: "reportClosable",
  "permission-ask": "reportClosable",
  "permission-refused": "reportClosable",
  "by-hand": "reportClosableByHand",
  "moved-on": "reportClosableMovedOn",
};

/** Before the report, so it is known before its end is reached (F2) */
export function ClosableNotice({ closable }: { closable: ReportClosable }) {
  return (
    <div className="report-notice" role="status">
      <Phrase text={t(SAYS[closable])} />
    </div>
  );
}

export type CloseSessionState = "closing" | "failed" | null;

export const CLOSE_NOTE_ID = "report-close-session-note";

function noteOf(closable: ReportClosable, unsent: boolean, state: CloseSessionState): MessageName | null {
  if (closable.startsWith("permission")) return "reportCloseSessionPermission";
  if (state === "closing") return "reportCloseSessionClosing";
  if (unsent) return "reportCloseSessionWritten";
  if (closable === "checking") return "reportCloseSessionChecking";
  return state === "failed" ? "reportCloseSessionFailed" : null;
}

export interface CloseSessionProps {
  id: string;
  mock: boolean;
  closable: ReportClosable;
  // Something is written, which nobody would be left to read (F4)
  unsent: boolean;
  // The report is being ended or files are being attached
  busy: boolean;
  state: CloseSessionState;
  onPress: () => void;
}

const offersNothing = (closable: ReportClosable) => closable === "by-hand" || closable === "moved-on";

/** Closing the session is what such a report leads to, so its button takes the main look. While what is written keeps it
 * from being pressed, the read button is the way on */
export const closeLeads = ({ closable, unsent }: Pick<CloseSessionProps, "closable" | "unsent">) =>
  closable === "ready" && !unsent;

/** Its line says what becomes of what is written for both buttons, so the read button's own line isn't shown */
export const saysWritten = (closable: ReportClosable) => closable === "ready" || closable === "checking";

/** The press beside the read button (F3), or what gets the permission it needs */
export function CloseSessionButton({ id, mock, closable, unsent, busy, state, onPress }: CloseSessionProps) {
  const [asking, setAsking] = useState(false);
  if (offersNothing(closable)) return null;
  const ask = () => {
    if (mock) return console.info(`[mock] ${closable}`);
    if (closable === "permission-refused") return void invoke("reports_open_automation_settings").catch(() => {});
    setAsking(true);
    void invoke("reports_ask_automation", { id })
      .catch(() => {})
      .finally(() => setAsking(false));
  };
  const permission = closable === "permission-ask" || closable === "permission-refused";
  return (
    <button
      type="button"
      className="report-secondary report-close-session"
      disabled={permission ? asking : closable !== "ready" || unsent || busy}
      aria-describedby={noteOf(closable, unsent, state) ? CLOSE_NOTE_ID : undefined}
      onClick={permission ? ask : onPress}
    >
      {t(!permission ? "reportCloseSession" : closable === "permission-ask" ? "reportAllowTerminal" : "reportOpenSettings")}
    </button>
  );
}

/** Why it can't be pressed, or what came of it. Its room is kept while it says nothing, so what is under it doesn't move
 * when the first comment comes */
export function CloseSessionNote({ closable, unsent, state }: Pick<CloseSessionProps, "closable" | "unsent" | "state">) {
  if (offersNothing(closable)) return null;
  const note = noteOf(closable, unsent, state);
  return (
    <p id={CLOSE_NOTE_ID} className="report-read-written report-close-session-note" role="status" data-shown={note !== null}>
      {note ? <Phrase text={t(note)} /> : "\u00a0"}
    </p>
  );
}
