// lib/app-list.ts joined to the app's commands and events
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { followAppList } from "@/lib/app-list";
import { listenAll, type AppWideEvent } from "@/lib/window-events";

// Something that came longer ago than this when first seen (one left from before a restart) isn't read aloud
export const READ_ALOUD_FRESH_MS = 60_000;

/** Calls set with the list from command, until the function returned is called; event only makes a change show at once */
export function followCommand<T>(command: string, event: AppWideEvent, set: (list: T[]) => void): () => void {
  return followAppList<T>(
    () => invoke<T[]>(command),
    (onList) => listenAll<T[]>(event, (e) => onList(e.payload)),
    set,
  );
}

/**
 * followCommand's list as state. With mock set (the mock screen), mock() instead, made again when mockKey changes (the
 * mock's count, and its birds that come after the first render)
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
    return followCommand(command, event, setList);
  }, [command, event, enabled, mocked, mocked ? mockKey : 0]);

  return list;
}
