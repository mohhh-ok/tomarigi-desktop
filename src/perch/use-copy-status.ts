import { useEffect, useState } from "react";
import { copyStatus, type CopyStatus } from "@/lib/copy-status";

/** What the last press of a Copy button did, for a moment (`copyStatus`): `[status, show]` */
export function useCopyStatus(): [CopyStatus, (copied: boolean) => void] {
  const [status, setStatus] = useState<CopyStatus>(null);
  const [control] = useState(() => copyStatus(setStatus));
  useEffect(() => control.stop, [control]);
  return [status, control.show];
}
