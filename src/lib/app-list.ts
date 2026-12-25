// A page's copy of a list the app holds (reports, close requests). It doesn't rely on the list's event alone, which may
// not reach the page (lib/keep-listening.ts)

export const REREAD_MS = 3_000;

export function followAppList<T>(
  read: () => Promise<T[]>,
  listen: (onList: (list: T[]) => void) => Promise<() => void>,
  set: (list: T[]) => void,
  rereadMs = REREAD_MS,
): () => void {
  let stopped = false;
  // Each read and event takes the next number; what is older than the list shown is dropped. A read isn't waited for by
  // the next one: an answer that never comes would stop them all
  let begun = 0;
  let shownTurn = 0;
  let shown: string | undefined;
  let off: (() => void) | undefined;

  const show = (turn: number, list: T[]) => {
    if (stopped || turn < shownTurn) return;
    shownTurn = turn;
    const text = JSON.stringify(list);
    if (text === shown) return;
    shown = text;
    set(list);
  };
  const reread = () => {
    const turn = ++begun;
    void read().then(
      (list) => show(turn, list),
      (e) => console.warn("[tomarigi] reading the app's list failed", e),
    );
  };

  reread();
  const timer = setInterval(reread, rereadMs);
  void listen((list) => show(++begun, list)).then((unlisten) => {
    if (stopped) unlisten();
    else off = unlisten;
  });

  return () => {
    stopped = true;
    clearInterval(timer);
    off?.();
  };
}
