// The scan in the app log, for checking against the transcripts without looking at the screen: a line per session, only
// when the sessions or their states changed
import { invoke } from "@tauri-apps/api/core";
import type { SessionView } from "./session-types";

export function scanLogger(): (views: readonly SessionView[]) => void {
  let last = "";
  return (views) => {
    const signature = views.map((v) => `${v.id}:${v.state}`).join(",");
    if (signature === last) return;
    last = signature;
    const lines = views.map((v) => `${v.state.padEnd(7)} ${v.project} ${v.id.split("/").slice(1).join("/")}`);
    void invoke("log", { line: `[scan] ${views.length} sessions\n${lines.join("\n")}` });
  };
}
