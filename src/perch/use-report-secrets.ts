// The secret fields of the report shown (docs/design/reports.md "Secret fields (#85)", "The page"): what the window holds
// of them, and what can be done with them (report-secret-saving.ts)
import { useEffect, useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { OpenReport, OpenReports } from "@/lib/open-reports";
import { secretSaving, type SecretFiles, type SecretSaving } from "@/lib/report-secret-saving";
import { secretsIn, type SecretLook, type SecretSaved } from "@/lib/report-secrets";

export type ReportSecrets = Pick<OpenReport, "looks" | "entered" | "refused"> & { saving: boolean } & SecretSaving;

export function useReportSecrets({
  id,
  open,
  markdown,
  mock,
  hold,
}: {
  id: string;
  open: OpenReports;
  markdown: string | undefined;
  mock?: SecretFiles;
  /** A question is open over the fields: what they show stays as it was when it was asked */
  hold: boolean;
}): ReportSecrets {
  const fields = useMemo(() => secretsIn(markdown ?? ""), [markdown]);
  const does = useMemo(() => {
    const files: SecretFiles = mock ?? {
      look: () => invoke<SecretLook[]>("reports_secrets_look", { id }).catch(() => null),
      save: (field, seen, value) =>
        invoke<SecretSaved>("reports_secret_save", { id, field, seen, value }).catch((): SecretSaved => ({ saved: false, why: "failed", fields: [] })),
    };
    return secretSaving(open, id, fields, files);
  }, [open, id, fields, mock]);

  const holdRef = useRef(hold);
  holdRef.current = hold;
  useEffect(() => {
    const look = () => void (holdRef.current || does.look());
    look();
    // Back from an editor, where the file may have been mended
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [does]);

  const { looks, entered, refused, saving } = open.of(id);
  return { looks, entered, refused, saving: !!saving, ...does };
}
