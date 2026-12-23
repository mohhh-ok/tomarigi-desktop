// Entering, looking, saving and what a send saves first, for one report's secret fields (docs/design/reports.md "Secret
// fields (#85)", "The page"). All that changes is in the window's OpenReports, so it goes on while another report is
// shown. What is entered is there and in the save command: never in the draft, a comment, a log line or a message
import type { OpenReport, OpenReports, SendWith } from "./open-reports";
import { judgeSecret, looksOf, strayed, type SaveWhy, type SecretField, type SecretLook, type SecretSaved } from "./report-secrets";

/** The app's two commands (report_secrets.rs) */
export interface SecretFiles {
  /** Null when the app couldn't be asked */
  look: () => Promise<SecretLook[] | null>;
  save: (field: number, seen: Pick<SecretLook, "path" | "act">, value: string) => Promise<SecretSaved>;
}

function without<T>(map: ReadonlyMap<number, T>, field: number): ReadonlyMap<number, T> {
  const left = new Map(map);
  left.delete(field);
  return left;
}

export function secretSaving(open: OpenReports, id: string, fields: readonly SecretField[], files: SecretFiles) {
  const now = () => open.of(id);
  const change = (change: Partial<OpenReport>) => open.change(id, change);
  const inOrder = () => [...now().entered.keys()].sort((a, b) => a - b);

  // The app gives none both for a report that has ended, whose fields stay as they were shown, and for one in which it
  // found no field where the page did, whose fields can't be used
  const putLooks = (got: readonly SecretLook[]) => {
    if (got.length || !now().looks) change({ looks: looksOf(fields, got) });
  };
  const look = async (): Promise<readonly SecretLook[]> => {
    if (!fields.length) return [];
    const turn = now().looked + 1;
    change({ looked: turn });
    const got = await files.look();
    if (got && turn === now().looked) putLooks(got);
    return got?.length ? looksOf(fields, got) : (now().looks ?? []);
  };

  const refuse = (field: number, why: SaveWhy) => change({ refused: new Map(now().refused).set(field, why) });
  const enter = (field: number, value: string) => {
    const { entered, refused, notSaved } = now();
    change({
      entered: value ? new Map(entered).set(field, value) : without(entered, field),
      refused: without(refused, field),
      notSaved: !value && notSaved?.field === field ? null : notSaved,
    });
  };

  const saveOne = async (field: number): Promise<boolean> => {
    const value = now().entered.get(field) ?? "";
    const at = now().looks?.[field];
    const judged = judgeSecret(value);
    if ("refused" in judged) {
      refuse(field, judged.refused);
      return false;
    }
    if (!at?.path || !at.act) return false;
    const answer = await files.save(field, { path: at.path, act: at.act }, value);
    change({ looked: now().looked + 1 });
    putLooks(answer.fields);
    if (answer.saved) enter(field, "");
    else refuse(field, answer.why ?? "failed");
    return answer.saved;
  };
  const running = async <T>(work: Promise<T>): Promise<T> => {
    change({ saving: work });
    try {
      return await work;
    } finally {
      if (now().saving === work) change({ saving: null });
    }
  };
  /** The field's own button: nothing while a save or a send runs, so a second press doesn't save it twice */
  const save = async (field: number): Promise<boolean> => !now().saving && !now().ending && running(saveOne(field));

  /** Saves everything entered, in report order, only as `reviewed` had it; the field that couldn't be saved, or null */
  const saveAll = async (reviewed: readonly SecretLook[]): Promise<number | null> => {
    for (const field of inOrder()) {
      // Another save of this send may have made the file or added to it, but nothing else may have changed
      const at = now().looks?.[field];
      const changed = strayed(reviewed[field], at) || (at?.act === "replace" && reviewed[field].act !== "replace");
      if (changed) refuse(field, "changed");
      if (changed || !(await saveOne(field))) return field;
    }
    return null;
  };

  /** Before a send, whichever way it is sent: waits for the save that runs, reads the files again and saves what is
   * entered. `agreed`: the values the user agreed to replace. False when the send stops here, with why it did put in
   * the report: a question, or the field that couldn't be saved */
  const beforeSend = async (with_: SendWith, agreed: readonly SecretLook[]): Promise<boolean> => {
    // As the user saw them when they sent it, before the save that runs brings new ones
    const shown = now().looks ?? [];
    await now().saving?.catch(() => {});
    if (!now().entered.size) return true;
    const looks = await look();
    const moved = inOrder().filter((field) => strayed(shown[field], looks[field]));
    moved.forEach((field) => refuse(field, "changed"));
    const replaced = inOrder().map((field) => looks[field]).filter((l) => l?.act === "replace");
    if (!moved.length && replaced.some((l) => !agreed.some((a) => a.path === l.path && a.key === l.key))) {
      change({ replaceAsk: { with_, looks: replaced } });
      return false;
    }
    const field = moved[0] ?? (await running(saveAll(looks)));
    if (field === null) return true;
    change({ notSaved: { field, read: !!with_.read } });
    return false;
  };

  return { look, enter, refuse, save, beforeSend };
}

export type SecretSaving = ReturnType<typeof secretSaving>;
