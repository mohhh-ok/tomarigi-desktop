import { kvGet, kvPut } from "./kv";
import { REPORTS_OPEN_BY_DEFAULT } from "./this-app";

export const KEY_REPORTS_AUTO_OPEN = "reportsAutoOpen";

/** A report's window opens by itself when it comes (docs/design/reports.md R17) */
export async function loadReportsAutoOpen(): Promise<boolean> {
  return ((await kvGet(KEY_REPORTS_AUTO_OPEN)) ?? REPORTS_OPEN_BY_DEFAULT) === true;
}

export async function saveReportsAutoOpen(on: boolean): Promise<void> {
  await kvPut(KEY_REPORTS_AUTO_OPEN, on);
}
