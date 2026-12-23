// What is entered in a report's secret fields, and saving it (docs/design/reports.md "Secret fields (#85)", "The page").
// What is entered is in this state, in the window's map while another report is shown, and in the save command: never
// in the draft, a comment, a log line or a message
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { judgeSecret, looksOf, secretsIn, type SaveWhy, type SecretLook, type SecretSaved } from "@/lib/report-secrets";
import type { MockSecrets } from "./mock-secrets";

export type Entered = ReadonlyMap<number, string>;

export interface ReportSecrets {
  /** Undefined until the app has answered */
  looks: SecretLook[] | undefined;
  entered: Entered;
  refused: ReadonlyMap<number, SaveWhy>;
  saving: boolean;
  enter: (field: number, value: string) => void;
  refuse: (field: number, why: SaveWhy) => void;
  save: (field: number) => Promise<boolean>;
  /** Reads the files again, and gives those that what is entered would replace a value in */
  replaced: () => Promise<SecretLook[]>;
  /** Saves everything entered, in report order; the field that couldn't be saved, or null */
  saveAll: () => Promise<number | null>;
}

const NONE: Entered = new Map();

function without<T>(map: ReadonlyMap<number, T>, field: number): ReadonlyMap<number, T> {
  const left = new Map(map);
  left.delete(field);
  return left;
}

export function useReportSecrets({
  id,
  markdown,
  mock,
  entered: before,
  onEntered,
}: {
  id: string;
  markdown: string | undefined;
  mock?: MockSecrets;
  entered?: Entered;
  onEntered: (entered: Entered) => void;
}): ReportSecrets {
  const fields = useMemo(() => secretsIn(markdown ?? ""), [markdown]);
  const [looks, setLooks] = useState<SecretLook[]>();
  const [entered, setEntered] = useState<Entered>(before ?? NONE);
  const [refused, setRefused] = useState<ReadonlyMap<number, SaveWhy>>(new Map());
  const [saving, setSaving] = useState(false);
  // Read by a save or a send that goes on after the render it began in, or after its report left the window
  const now = useRef({ looks, entered, onEntered });
  now.current.onEntered = onEntered;

  const putEntered = useCallback((next: Entered) => {
    now.current.entered = next;
    setEntered(next);
    now.current.onEntered(next);
  }, []);

  // An answer that a later one overtook says how the files were before a save
  const asked = useRef(0);
  const putLooks = useCallback(
    (got: SecretLook[]) => {
      if (!got.length) return;
      now.current.looks = looksOf(fields, got);
      setLooks(now.current.looks);
    },
    [fields],
  );
  const look = useCallback(async () => {
    if (!fields.length) return;
    const turn = ++asked.current;
    const got = mock ? mock.look() : await invoke<SecretLook[]>("reports_secrets_look", { id }).catch(() => []);
    if (turn === asked.current) putLooks(got);
  }, [id, fields, mock, putLooks]);
  useEffect(() => {
    void look();
    // Back from an editor, where the file may have been mended
    const onFocus = () => void look();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [look]);

  const refuse = useCallback((field: number, why: SaveWhy) => setRefused((m) => new Map(m).set(field, why)), []);
  const enter = useCallback(
    (field: number, value: string) => {
      setRefused((m) => without(m, field));
      putEntered(value ? new Map(now.current.entered).set(field, value) : without(now.current.entered, field));
    },
    [putEntered],
  );

  const saveOne = useCallback(
    async (field: number): Promise<boolean> => {
      const value = now.current.entered.get(field) ?? "";
      const at = now.current.looks?.[field];
      const judged = judgeSecret(value);
      if ("refused" in judged) {
        refuse(field, judged.refused);
        return false;
      }
      if (!at?.path || !at.act) return false;
      const seen = { path: at.path, act: at.act };
      const answer = mock
        ? await mock.save(field, value)
        : await invoke<SecretSaved>("reports_secret_save", { id, field, seen, value }).catch((): SecretSaved => ({ saved: false, why: "failed", fields: [] }));
      asked.current++;
      putLooks(answer.fields);
      if (answer.saved) enter(field, "");
      else refuse(field, answer.why ?? "failed");
      return answer.saved;
    },
    [id, mock, enter, refuse, putLooks],
  );
  // One at a time, so a second press doesn't save what the first is saving
  const running = useRef(false);
  const alone = useCallback(async <T,>(work: () => Promise<T>, busy: T): Promise<T> => {
    if (running.current) return busy;
    running.current = true;
    setSaving(true);
    try {
      return await work();
    } finally {
      running.current = false;
      setSaving(false);
    }
  }, []);
  const save = useCallback((field: number) => alone(() => saveOne(field), false), [alone, saveOne]);
  const inOrder = () => [...now.current.entered.keys()].sort((a, b) => a - b);
  const saveAll = useCallback(async () => {
    const first = inOrder()[0];
    if (first === undefined) return null;
    return alone(async () => {
      for (const field of inOrder()) if (!(await saveOne(field))) return field;
      return null;
    }, first);
  }, [alone, saveOne]);
  const replaced = useCallback(async () => {
    if (!now.current.entered.size) return [];
    await look();
    return inOrder().flatMap((field) => {
      const at = now.current.looks?.[field];
      return at?.act === "replace" ? [at] : [];
    });
  }, [look]);

  return { looks, entered, refused, saving, enter, refuse, save, replaced, saveAll };
}
