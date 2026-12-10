import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { uiLanguage } from "@/lib/i18n";
import {
  asksParentPayload,
  judgeAsksParent,
  nextAngry,
  summarizeTurn,
  turnOutcome,
  turnPayload,
  type TurnOutcome,
} from "@/lib/summarize";
import { loadActiveAiProvider } from "@/lib/api-keys";
import { appendConciergeLog } from "@/lib/concierge";
import { recordTurnVerdict, type SessionView } from "@/lib/sessions";
import { needsAsksParent, withAsksParent, withTurnVerdict, type AsksParentAnswer } from "@/lib/turn-verdict";
import {
  keepTurnAnswer,
  keptAnger,
  loadAsksParent,
  loadTurnVerdicts,
  newerAnger,
  saveAsksParent,
  saveTurnVerdicts,
  shouldAskTurn,
  turnKey,
  type Anger,
  type KeptTurnAnswers,
} from "@/lib/turn-verdict-store";

export { turnKey };

/** The answers kept in the settings store for one request. keptRef is null until loaded (nothing is asked before) */
function useKeptTurnAnswers<T>(
  load: () => Promise<KeptTurnAnswers<T>>,
  save: (list: KeptTurnAnswers<T>) => Promise<void>,
  what: string,
) {
  const keptRef = useRef<KeptTurnAnswers<T> | null>(null);
  const [kept, setKept] = useState<ReadonlyMap<string, T>>(new Map());
  useEffect(() => {
    void load()
      .catch(() => [] as KeptTurnAnswers<T>)
      .then((list) => {
        // An answer that came while loading is kept too
        const merged = (keptRef.current ?? []).reduce((all, [key, value]) => keepTurnAnswer(all, key, value), list);
        keptRef.current = merged;
        setKept(new Map(merged));
      });
  }, [load]);
  const keep = useCallback(
    (key: string, value: T) => {
      const next = keepTurnAnswer(keptRef.current ?? [], key, value);
      keptRef.current = next;
      setKept(new Map(next));
      void save(next).catch((e) => console.warn(`[tomarigi] failed to save ${what}`, e));
    },
    [save, what],
  );
  return { keptRef, kept, keep };
}

/** Per-turn requests made from each scan (docs/design/turn-verdicts.md "Turn verdicts": one verdict per finished turn, from two
 * requests (summarizeTurn), gives the speech bubble line, the "?", and the anger mark), and the sessions with those results attached for display.
 * summarySetUp: an OpenAI / Anthropic key is saved, or Local is set up */
export function useTurnJudgements(sessions: SessionView[], summarySetUp: boolean) {
  // Results keyed by turn (turnKey). Turns whose request has started go into requestedRef and aren't re-requested on
  // every poll; the "?" is pending until the answer comes. Turns that leave the screen are dropped. Once working,
  // reply is gone and the bubble and the "?" go with it
  const [turns, setTurns] = useState<Record<string, TurnOutcome>>({});
  const requestedRef = useRef(new Set<string>());
  // The anger mark, keyed by session id: whether the latest judged turn had an abusive message, with that turn's reply
  // time. It stays until the next turn's verdict, also while the next turn is working, and isn't changed by a failed
  // request (docs/design/anger-mark.md "Anger mark for abuse toward the AI"). A kept turn isn't asked again, so its mark comes
  // from the kept answers (keptAnger) and the newer of the two is shown
  const [anger, setAnger] = useState<Record<string, Anger>>({});
  const setUpRef = useRef(false);
  useEffect(() => {
    setUpRef.current = summarySetUp;
  }, [summarySetUp]);
  // The verdicts already answered, kept in the settings store: a turn in it isn't asked about again after a reload or a
  // restart, and its first answer stays (docs/design/turn-verdicts.md "Turn verdicts"). null until loaded; nothing is asked before
  const { keptRef, kept, keep: keepVerdict } = useKeptTurnAnswers(loadTurnVerdicts, saveTurnVerdicts, "turn verdicts");

  // Ask once about a stopped turn (done / dozing with a reply), including those on screen at launch. The done chirp
  // and readout don't wait for it
  const requestJudgements = useCallback((views: SessionView[]) => {
    const liveTurns = new Set<string>();
    const liveSessions = new Set<string>();
    for (const view of views) {
      liveSessions.add(view.id);
      // Views that already have a summary or a verdict (mock) aren't sent
      // A reply held by a pending wake is asked about too: its verdict tells whether it asks (withTurnVerdict)
      const asked = view.reply ? { reply: view.reply, userMessages: view.userMessages } : view.heldByWake;
      if (!asked || view.summary || view.ask) continue;
      const { reply, userMessages = [] } = asked;
      const key = turnKey(view.id, reply.at);
      liveTurns.add(key);
      if (!shouldAskTurn(key, setUpRef.current, requestedRef.current, keptRef.current)) continue;
      requestedRef.current.add(key);
      const { id, project } = view;
      setTurns((current) => ({ ...current, [key]: { ask: { status: "pending" } } }));
      void (async () => {
        const provider = await loadActiveAiProvider();
        if (!provider) {
          setTurns((current) => {
            const next = { ...current };
            delete next[key];
            return next;
          });
          return;
        }
        const payload = turnPayload(uiLanguage(), reply.text, userMessages.map((m) => m.text));
        const result = await summarizeTurn(provider, payload);
        const outcome = turnOutcome(result);
        // A local model's answer that isn't JSON matching the schema is no summary (docs/design/byok-api-keys.md "BYOK API keys",
        // Local AI), recorded as such in the app log and the debug log screen
        const noMatchingJson = !result.ok && result.noMatchingJson === true;
        const head = result.ok
          ? `ok len=${outcome.line?.length ?? 0} asking=${result.verdict.asking} abusive=${result.verdict.abusive} continuing=${result.verdict.continuing} finished_own_work=${result.verdict.finishedOwnWork ?? "-"}`
          : noMatchingJson
            ? "no summary no-matching-json"
            : `error=${result.kind}`;
        void invoke("log", { line: `[bubble] ${head} user_messages=${userMessages.length} ${project}` });
        if (noMatchingJson) {
          appendConciergeLog({
            at: Date.now(),
            kind: "none",
            source: "bubble",
            text: `no summary (answer didn't match the schema) ${project}`,
          });
        }
        recordTurnVerdict(id, reply.at, outcome.ask, outcome.abusive, outcome.continuing, outcome.finishedOwnWork);
        // Only an answer is kept: a failed request is asked again after a reload or a restart
        if (result.ok) keepVerdict(key, outcome);
        setTurns((current) => (requestedRef.current.has(key) ? { ...current, [key]: outcome } : current));
        if (outcome.abusive === undefined) return;
        setAnger((current) => {
          const before = current[id];
          // An answer for an older turn that comes after a newer one doesn't overwrite it
          const after = newerAnger(before, { at: reply.at, angry: nextAngry(before?.angry ?? false, outcome) });
          return after === before ? current : { ...current, [id]: after! };
        });
      })();
    }
    for (const key of requestedRef.current) {
      if (!liveTurns.has(key)) requestedRef.current.delete(key);
    }
    setTurns((current) => {
      const stale = Object.keys(current).filter((key) => !liveTurns.has(key));
      if (stale.length === 0) return current;
      const next = { ...current };
      for (const key of stale) delete next[key];
      return next;
    });
    setAnger((current) => {
      const stale = Object.keys(current).filter((id) => !liveSessions.has(id));
      if (stale.length === 0) return current;
      const next = { ...current };
      for (const id of stale) delete next[id];
      return next;
    });
  }, []);

  // Attach the results only to the bird of the same turn (if the turn changes, turnKey changes and they aren't
  // attached). mock holds summary / ask / angry directly, so they aren't overwritten
  const verdictSessions = useMemo(
    () =>
      sessions.map((s) => {
        // The anger mark only works while a summary provider is set up, so removing it clears the mark
        const angry = s.angry ?? (summarySetUp ? newerAnger(keptAnger(kept, s.id), anger[s.id])?.angry : undefined);
        if (angry !== undefined && s.angry === undefined) s = { ...s, angry };
        const reply = s.reply ?? s.heldByWake?.reply;
        const key = reply ? turnKey(s.id, reply.at) : undefined;
        const turn = key ? (kept.get(key) ?? turns[key]) : undefined;
        return withTurnVerdict(s, turn);
      }),
    [sessions, turns, kept, anger, summarySetUp],
  );

  // The third request (judgeAsksParent): whether the messages a taken-over session's turn sent its parent put its
  // question to the parent. Asked once per turn, only once the turn verdict says asking, and kept like the verdicts
  // (docs/design/turn-verdicts.md "Whether a question is put to the parent")
  const [asksParent, setAsksParent] = useState<Record<string, AsksParentAnswer>>({});
  const asksRequestedRef = useRef(new Set<string>());
  const {
    keptRef: keptAsksRef,
    kept: keptAsks,
    keep: keepAsks,
  } = useKeptTurnAnswers(loadAsksParent, saveAsksParent, "asks-parent answers");
  useEffect(() => {
    const live = new Set<string>();
    for (const view of verdictSessions) {
      if (!needsAsksParent(view)) continue;
      const { id, project, reply, parentMessages = [] } = view;
      const key = turnKey(id, reply!.at);
      live.add(key);
      if (!shouldAskTurn(key, setUpRef.current, asksRequestedRef.current, keptAsksRef.current)) continue;
      asksRequestedRef.current.add(key);
      setAsksParent((current) => ({ ...current, [key]: { status: "pending" } }));
      void (async () => {
        const provider = await loadActiveAiProvider();
        if (!provider) {
          asksRequestedRef.current.delete(key);
          setAsksParent((current) => {
            const next = { ...current };
            delete next[key];
            return next;
          });
          return;
        }
        const result = await judgeAsksParent(provider, asksParentPayload(reply!.text, parentMessages));
        const head = result.ok ? `ok asks_parent=${result.verdict}` : `error=${result.kind}`;
        void invoke("log", { line: `[asks-parent] ${head} messages=${parentMessages.length} ${project}` });
        appendConciergeLog({
          at: Date.now(),
          kind: "none",
          source: "bubble",
          text: `asks parent: ${result.ok ? String(result.verdict) : `error ${result.kind}`} ${project}`,
        });
        const answer: AsksParentAnswer = result.ok ? { status: "answered", asksParent: result.verdict } : { status: "error" };
        if (result.ok) keepAsks(key, result.verdict);
        setAsksParent((current) => (asksRequestedRef.current.has(key) ? { ...current, [key]: answer } : current));
      })();
    }
    for (const key of asksRequestedRef.current) {
      if (!live.has(key)) asksRequestedRef.current.delete(key);
    }
  }, [verdictSessions]);

  const displaySessions = useMemo(
    () =>
      verdictSessions.map((s) => {
        if (!s.reply) return s;
        const key = turnKey(s.id, s.reply.at);
        const kept = keptAsks.get(key);
        return withAsksParent(s, kept !== undefined ? { status: "answered", asksParent: kept } : asksParent[key]);
      }),
    [verdictSessions, asksParent, keptAsks],
  );

  return { requestJudgements, displaySessions };
}
