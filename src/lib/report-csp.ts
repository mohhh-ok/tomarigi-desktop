// The report window's Content Security Policy (docs/design/reports.md "Checks the window's commands make (RB6)"). A
// report is Markdown from an agent that may carry text from outside; it is rendered with HTML off, but should a
// rendering bug ever let markup through, nothing in it may load a script, reach the network or frame another page.
// Every window loads the same index.html, so the policy is added as a <meta> by the report window alone, before anything
// is rendered (a policy once in force isn't lifted by removing the element)

// Images and players take only the report's own copies (R13), as the layout puts nothing else on them: macOS and Linux
// serve the custom scheme as `<scheme>://localhost/`, Windows as `http://<scheme>.localhost/` (convertFileSrc); blob
// for the browser mock, whose copies are made in the page, and for attachments' thumbnails. Not data: nor the page's own
// origin (tools/report-csp-check.mjs)
const COPIES = "tomarigi-report: http://tomarigi-report.localhost blob:";
// Tauri's IPC, the same two ways
const IPC = "ipc: http://ipc.localhost";

/** The policy; `dev` adds Vite's hot-reload socket and its injected <style> tags of a dev run */
export function reportCsp(dev: boolean): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${COPIES}`,
    `media-src ${COPIES}`,
    "font-src 'self' data:",
    `connect-src 'self' ${IPC}${dev ? " ws://localhost:* ws://127.0.0.1:*" : ""}`,
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

export function isReportView(search: string): boolean {
  return new URLSearchParams(search).get("view") === "report";
}

/** Puts the policy in force in the report window; nothing elsewhere. Blocked loads go to the app log */
export function applyReportCsp(doc: Document, search: string, dev: boolean, log: (line: string) => void): void {
  if (!isReportView(search)) return;
  const meta = doc.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = reportCsp(dev);
  doc.head.prepend(meta);
  doc.addEventListener("securitypolicyviolation", (e) =>
    log(`[reports] blocked by the window's policy: ${e.effectiveDirective} ${e.blockedURI}`),
  );
}
