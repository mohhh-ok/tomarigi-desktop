// What is read aloud of the reports: that one has come, and the answer to a close request
import { t, uiLanguage } from "./i18n";
import { closeRequestText, type CloseRequestLine } from "./close-requests";
import { enqueueNameThenBody, readoutAvailable, sanitizeProjectForSpeech, sanitizeSnippetForSpeech } from "./readout";

/** Reads that a report has come (docs/design/reports.md), once. The caller applies "Read aloud" */
export function speakReportCame(name: string): void {
  if (!readoutAvailable()) return;
  enqueueNameThenBody(t("reportCame", sanitizeProjectForSpeech(name)), undefined, uiLanguage(), "concierge", name);
}

/** A close request line's words for readout: the name and the session's reason cleaned as any other text read */
export function closeRequestSpeech(line: Pick<CloseRequestLine, "state" | "reason" | "name">): string {
  const reason = line.reason === undefined ? undefined : sanitizeSnippetForSpeech(line.reason);
  return closeRequestText({ ...line, reason }, sanitizeProjectForSpeech(line.name), false);
}

/** Reads a close request's line once it is answered (docs/design/close-requests.md, C6). The caller applies "Read aloud" */
export function speakCloseRequest(line: Pick<CloseRequestLine, "state" | "reason" | "name">): void {
  if (!readoutAvailable()) return;
  enqueueNameThenBody(closeRequestSpeech(line), undefined, uiLanguage(), "concierge", line.name);
}
