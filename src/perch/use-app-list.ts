// A list the app keeps (reports, close requests) as React state (lib/app-list.ts)
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { followAppList } from "@/lib/app-list";
import { listenAll, type AppWideEvent } from "@/lib/window-events";

// Something that came longer ago than this when first seen (one left from before a restart) isn't read aloud
export const READ_ALOUD_FRESH_MS = 60_000;

/**
 * The app's list from command, kept up to date by event. With mock set (the mock screen), mock() instead, made again
 * when mockKey changes (the mock's count, and its birds that come after the first render)
 */
export function useAppList<T>(
  command: string,
  event: AppWideEvent,
  enabled: boolean,
  mock: (() => T[]) | undefined,
  mockKey: string,
): T[] {
  const [list, setList] = useState<T[]>([]);
  const mockRef = useRef(mock);
  mockRef.current = mock;
  const mocked = mock !== undefined;

  useEffect(() => {
    if (!enabled) return;
    if (mockRef.current) {
      setList(mockRef.current());
      return;
    }
    return followAppList<T>(
      () => invoke<T[]>(command),
      (onList) => listenAll<T[]>(event, (e) => onList(e.payload)),
      setList,
    );
  },[command, event, enabled, mocked, mocked ? mockKey : 0]);

  return list;
}
