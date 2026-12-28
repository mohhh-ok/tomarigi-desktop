// Whether reports can come to this app at all, for the report window with none in it (report_skill.rs `reports_not_ready`)
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { NotReady } from "@/lib/report-skill";

/** What keeps them from coming; null when nothing does, undefined until the app has said */
export function useNotReady(enabled: boolean, mock?: NotReady | null): NotReady | null | undefined {
  const [row, setRow] = useState(mock);
  const mocked = mock !== undefined;
  useEffect(() => {
    if (!enabled || mocked) return;
    const load = () => void invoke<NotReady | null>("reports_not_ready").then(setRow, () => setRow(null));
    load();
    // Turned on in the settings meanwhile
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [enabled, mocked]);
  return row;
}
