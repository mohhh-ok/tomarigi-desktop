// What the report window says and offers when the session can already be closed (docs/design/close-requests.md "Reports
// from a session that can already be closed", "The window")
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t, type MessageName } from "@/lib/i18n";
import type { OpenReport } from "@/lib/open-reports";
import type { ReportClosable } from "@/lib/reports";
import { Phrase } from "./phrase";

const SAYS: Record<ReportClosable, MessageName> = {
  checking: "reportClosableChecking",
  ready: "reportClosable",
  "permission-ask": "reportClosablePermission",
  "permission-refused": "reportClosableRefused",
  "by-hand": "reportClosableByHand",
  "moved-on": "reportClosableMovedOn",
};

/** Before the report, so it is known before its end is reached (F2) */
export function ClosableNotice({ closable, unsent }: Pick<CloseSessionProps, "closable" | "unsent">) {
  return (
    <div className="report-notice" role="status">
      {closable === "moved-on" ? (
        <>
          <strong>
            <Phrase text={t(SAYS[closable])} />
          </strong>{" "}
          <Phrase text={t("reportClosableMovedOnDetail")} />
        </>
      ) : (
        <Phrase text={t(closable === "ready" && unsent ? "reportClosableWritten" : SAYS[closable])} />
      )}
    </div>
  );
}

export type CloseSessionState = OpenReport["closeSession"];

export const CLOSE_NOTE_ID = "report-close-session-note";

function noteOf(closable: ReportClosable, unsent: boolean, state: CloseSessionState): MessageName {
  if (state === "closing") return "reportCloseSessionClosing";
  if (unsent) {
    if (closable === "checking") return "reportCloseSessionWrittenChecking";
    return closable === "ready" ? "reportCloseSessionWritten" : "reportCloseSessionWrittenPermission";
  }
  if (closable === "permission-ask") return "reportCloseSessionPermission";
  if (closable === "permission-refused") return "reportCloseSessionRefused";
  if (closable === "checking") return "reportCloseSessionChecking";
  return state === "failed" ? "reportCloseSessionFailed" : "reportCloseSessionPane";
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

/** Which button has the main look. Closing the session is what such a report leads to, so its button has it, or the one
 * that gets the permission. While that can only be waited for, none has, so the read button isn't pressed for it. With
 * something written, or no such button, it is as in any report: "Send to AI" or the read button */
export function leadOf({ closable, unsent }: Pick<CloseSessionProps, "closable" | "unsent">): "close" | "none" | undefined {
  if (unsent || offersNothing(closable)) return undefined;
  return closable === "checking" ? "none" : "close";
}

/** Another button stands beside the read button: one line under them says what becomes of what is written, in place of
 * the read button's own */
export const besideClose = (closable: ReportClosable) => !offersNothing(closable);

/** The press beside the read button (F3), or what gets the permission it needs */
export function CloseSessionButton({ id, mock, closable, unsent, busy, onPress }: CloseSessionProps) {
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
      aria-describedby={CLOSE_NOTE_ID}
      onClick={permission ? ask : onPress}
    >
      {t(!permission ? "reportCloseSession" : closable === "permission-ask" ? "reportAllowTerminal" : "reportOpenSettings")}
    </button>
  );
}

/** What a press does, why it can't be pressed, or what came of it */
export function CloseSessionNote({ closable, unsent, state }: Pick<CloseSessionProps, "closable" | "unsent" | "state">) {
  const line = useRef<HTMLParagraphElement>(null);
  const note = noteOf(closable, unsent, state);
  const failed = note === "reportCloseSessionFailed";
  // In a narrow window the band at the bottom may lie over the line, and the press would look as if it did nothing
  useEffect(() => {
    if (failed) line.current?.scrollIntoView({ block: "nearest" });
  }, [failed]);
  if (offersNothing(closable)) return null;
  return (
    <p ref={line} id={CLOSE_NOTE_ID} className="report-read-written report-close-session-note" role="status" data-failed={failed || undefined}>
      {note === "reportCloseSessionClosing" && <span className="busy-ring" aria-hidden />}
      <Phrase text={t(note)} />
    </p>
  );
}
