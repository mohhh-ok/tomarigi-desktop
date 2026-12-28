import { kvGet, kvPut } from "./kv";

export const KEY_REPORTS_AUTO_OPEN = "reportsAutoOpen";

/** A report's window opens by itself when it comes (docs/design/reports.md R17). Off by default */
export async function loadReportsAutoOpen(): Promise<boolean> {
  return (await kvGet(KEY_REPORTS_AUTO_OPEN)) === true;
}

export async function saveReportsAutoOpen(on: boolean): Promise<void> {
  await kvPut(KEY_REPORTS_AUTO_OPEN, on);
}
