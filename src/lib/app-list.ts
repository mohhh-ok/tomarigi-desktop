// Keeps a page's copy of a list the app holds (reports, close requests): read once, replaced by each event, and read
// again every rereadMs, so a list whose event didn't reach the page is right again soon (lib/keep-listening.ts says how
// an event is lost)

export const REREAD_MS = 3_000;

export function followAppList<T>(
  read: () => Promise<T[]>,
  listen: (onList: (list: T[]) => void) => Promise<() => void>,
  set: (list: T[]) => void,
  rereadMs = REREAD_MS,
): () => void {
  let stopped = false;
  let events = 0;
  let shown: string | undefined;
  let off: (() => void) | undefined;

  const show = (list: T[]) => {
    const text = JSON.stringify(list);
    if (stopped || text === shown) return;
    shown = text;
    set(list);
  };
  let reading = false;
  const reread = async () => {
    if (reading) return;
    reading = true;
    const before = events;
    try {
      const list = await read();
      // An event that came while reading is newer than what was read
      if (events === before) show(list);
    } catch (e) {
      console.warn("[tomarigi] reading the app's list failed", e);
    } finally {
      reading = false;
    }
  };

  void reread();
  const timer = setInterval(() => void reread(), rereadMs);
  void listen((list) => {
    events += 1;
    show(list);
  }).then((unlisten) => {
    if (stopped) unlisten();
    else off = unlisten;
  });

  return () => {
    stopped = true;
    clearInterval(timer);
    off?.();
  };
}
