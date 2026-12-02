// The turn verdicts already answered, kept in the settings store so that a reload or a restart doesn't ask about the
// same turn again (docs/design/turn-verdicts.md "Turn verdicts": one verdict per turn, the first answer is the one used)
import { kvGet, kvPut } from "./settings-store";
import type { TurnOutcome } from "./summarize";

/** How many turns' verdicts are kept, the oldest dropped first (more than the turns on screen at once) */
export const MAX_KEPT_TURN_VERDICTS = 200;

const KEY_TURN_VERDICTS = "turnVerdicts";

/** Identifies a turn for the turn verdict. Same basis as the done event key (sessionId + time of the last response) */
export function turnKey(sessionId: string, at: number): string {
  return `${sessionId}:${at}`;
}

/** Whether a session's bird has the anger mark, from the verdict of the turn whose last reply was at `at` */
export type Anger = { at: number; angry: boolean };

/**
 * The anger mark from a session's kept verdicts: abusive of its latest turn (by reply time) whose verdict has it. A kept
 * turn isn't asked again, so after a reload or a restart the mark comes from here, and it stays until the next turn's
 * verdict (docs/design/anger-mark.md "Anger mark for abuse toward the AI")
 */
export function keptAnger(list: Iterable<[string, TurnOutcome]>, sessionId: string): Anger | undefined {
  const prefix = `${sessionId}:`;
  let latest: Anger | undefined;
  for (const [key, outcome] of list) {
    if (!key.startsWith(prefix) || outcome.abusive === undefined) continue;
    const rest = key.slice(prefix.length);
    const at = Number(rest);
    if (rest === "" || !Number.isFinite(at)) continue;
    if (!latest || at > latest.at) latest = { at, angry: outcome.abusive };
  }
  return latest;
}

/** The anger of the newer turn. For the same turn the later answer, b, is taken */
export function newerAnger(a: Anger | undefined, b: Anger | undefined): Anger | undefined {
  if (!a) return b;
  if (!b) return a;
  return b.at >= a.at ? b : a;
}

/** Turn key (turnKey) and the answer kept for it, oldest first */
export type KeptTurnAnswers<T> = [string, T][];

/** The list with key's answer added last. A key already kept keeps its first answer */
export function keepTurnAnswer<T>(list: KeptTurnAnswers<T>, key: string, value: T): KeptTurnAnswers<T> {
  if (list.some(([k]) => k === key)) return list;
  return [...list, [key, value] as [string, T]].slice(-MAX_KEPT_TURN_VERDICTS);
}

/** The kept list as saved, without entries that aren't a turn key and an answer isValue accepts (an older or broken value) */
export function parseKeptTurnAnswers<T>(saved: unknown, isValue: (v: unknown) => v is T): KeptTurnAnswers<T> {
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((e): e is [string, T] => Array.isArray(e) && typeof e[0] === "string" && isValue(e[1]))
    .slice(-MAX_KEPT_TURN_VERDICTS);
}

async function loadKeptTurnAnswers<T>(storeKey: string, isValue: (v: unknown) => v is T): Promise<KeptTurnAnswers<T>> {
  return parseKeptTurnAnswers(await kvGet(storeKey), isValue);
}

async function saveKeptTurnAnswers<T>(storeKey: string, list: KeptTurnAnswers<T>): Promise<void> {
  await kvPut(storeKey, list);
}

/** Turn key (turnKey) and its verdict, oldest first */
export type KeptTurnVerdicts = KeptTurnAnswers<TurnOutcome>;

const isOutcome = (v: unknown): v is TurnOutcome => {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  const ask = o.ask as { status?: unknown } | undefined;
  return (
    (ask?.status === "asking" || ask?.status === "not_asking") &&
    (o.line === undefined || typeof o.line === "string") &&
    (o.abusive === undefined || typeof o.abusive === "boolean") &&
    (o.continuing === undefined || typeof o.continuing === "boolean")
  );
};

export const keepTurnVerdict = keepTurnAnswer<TurnOutcome>;
export const parseKeptTurnVerdicts = (saved: unknown): KeptTurnVerdicts => parseKeptTurnAnswers(saved, isOutcome);
export const loadTurnVerdicts = (): Promise<KeptTurnVerdicts> => loadKeptTurnAnswers(KEY_TURN_VERDICTS, isOutcome);
export const saveTurnVerdicts = (list: KeptTurnVerdicts): Promise<void> => saveKeptTurnAnswers(KEY_TURN_VERDICTS, list);

// The third request's answers (asks_parent), under a key of their own so the kept verdicts keep their shape
const KEY_TURN_ASKS_PARENT = "turnAsksParent";

/** Turn key (turnKey) and whether its messages put the question to the parent, oldest first */
export type KeptAsksParent = KeptTurnAnswers<boolean>;

const isBoolean = (v: unknown): v is boolean => typeof v === "boolean";

export const keepAsksParent = keepTurnAnswer<boolean>;
export const parseKeptAsksParent = (saved: unknown): KeptAsksParent => parseKeptTurnAnswers(saved, isBoolean);
export const loadAsksParent = (): Promise<KeptAsksParent> => loadKeptTurnAnswers(KEY_TURN_ASKS_PARENT, isBoolean);
export const saveAsksParent = (list: KeptAsksParent): Promise<void> => saveKeptTurnAnswers(KEY_TURN_ASKS_PARENT, list);

/**
 * Whether to ask about a turn now: a summary provider is set up, its request hasn't started, the kept answers are
 * loaded (kept null until then), and the turn has no kept answer
 */
export function shouldAskTurn(
  key: string,
  setUp: boolean,
  requested: ReadonlySet<string>,
  kept: readonly (readonly [string, unknown])[] | null,
): boolean {
  return setUp && !requested.has(key) && kept !== null && !kept.some(([k]) => k === key);
}
