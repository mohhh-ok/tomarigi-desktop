import { useEffect, useState } from "react";
import { copyStatus } from "@/lib/copy-status";

/** What the last press of a Copy button said, for a moment (`copyStatus`): `[value, show(value, ms)]`; the timer goes
 * with the component */
export function useCopyStatus<T>(): [T | null, (value: T, ms: number) => void] {
  const [value, setValue] = useState<T | null>(null);
  const [control] = useState(() => copyStatus<T>(setValue));
  useEffect(() => control.stop, [control]);
  return [value, control.show];
}
