// A list the app keeps (reports, close requests): read once, then replaced each time the app emits it
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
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
    let off: (() => void) | undefined;
    let stopped = false;
    void invoke<T[]>(command).then((l) => !stopped && setList(l));
    void listenAll<T[]>(event, (e) => setList(e.payload)).then((unlisten) => {
      if (stopped) unlisten();
      else off = unlisten;
    });
    return () => {
      stopped = true;
      off?.();
    };
  }, [command, event, enabled, mocked, mocked ? mockKey : 0]);

  return list;
}
