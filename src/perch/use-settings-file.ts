// The settings file in the floating window, which owns the running state (docs/design/settings-file.md "Settings file", Detailed
// design (d)(e)): reading it at launch (and making it from the earlier settings once), taking each edit through the
// screen's checks (lib/settings-file.ts), and the note, this launch's list and the `[settings-file]` log lines. Which
// settings there are, and what an earlier version kept elsewhere, is the app's (SettingsFileApp)
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listenHere } from "@/lib/window-events";
import { t } from "@/lib/i18n";
import { WATCHED_AGENTS } from "@/lib/agents";
import { idbGet, loadVoiceInfo, saveVoiceInfo } from "@/lib/kv";
import { isReadableDir } from "@/lib/native-fs";
import { fetchIsVoicevoxEngine, fetchTtsVoices } from "@/lib/tts-server";
import { FROM_SETTINGS_FILE, notifySettingChanged } from "@/lib/settings-sync";
import { problemMessage, problemText } from "@/lib/settings-checks";
import { applyFileDoc, type ApplyDeps, type ApplyResult, type FieldChecks, type FileDoc } from "@/lib/settings-file";
import { defaultFileDoc, fileSettings, isUnsetNull, withoutUnsetNulls } from "@/lib/settings-file-fields";

/** What of the settings file is one app's */
export interface SettingsFileApp<D extends ApplyDeps> {
  checks: FieldChecks<D>;
  /** What every app's checks ask for, with what its own do */
  deps(shared: ApplyDeps): Promise<D>;
  /** At the first launch with a settings file: the values that aren't in the store */
  earlierValues(): Promise<FileDoc>;
}

interface Opened {
  state: "ok" | "missing" | "unreadable";
  doc: FileDoc | null;
  line: number | null;
  column: number | null;
  applied: FileDoc;
}

/** One line of the note and of this launch's list */
export interface FileNoteLine {
  id: number;
  at: number;
  text: string;
  /** A refused value or a file that couldn't be read (said in the error color) */
  problem: boolean;
  /** The file couldn't be read: nothing changed, so the note doesn't say it did */
  unreadable?: boolean;
}

const RECENT_LIMIT = 10;
const NOTE_MS = 6_000;

function log(line: string) {
  void invoke("log", { line }).catch(() => {});
}

async function readApplied(): Promise<FileDoc> {
  const fields = Object.keys(fileSettings());
  const values = await Promise.all(fields.map((field) => invoke<unknown>("settings_get", { field })));
  return Object.fromEntries(fields.map((field, i) => [field, values[i]]).filter(([, v]) => v !== null && v !== undefined));
}

/** The file as the earlier version's settings in IndexedDB make it (left there for going back to that version) */
async function fileDocFromStore(): Promise<FileDoc> {
  const doc: FileDoc = {};
  for (const [field, s] of Object.entries(fileSettings())) {
    if (s.storeKey) doc[field] = s.toFile(await idbGet(s.storeKey));
  }
  return doc;
}

async function applyDeps(): Promise<ApplyDeps> {
  const defaults = await invoke<{ path: string; exists: boolean }[]>("default_roots", {
    candidates: WATCHED_AGENTS.map((a) => ({ key: a.kind, kind: a.kind, rel: a.home })),
  }).catch(() => []);
  return {
    defaultRootPaths: defaults.map((d) => d.path),
    readable: isReadableDir,
    fetchTtsVoices,
    fetchIsVoicevoxEngine,
    say: t,
  };
}

/** Accepts what passed: Rust keeps it (the file isn't written) and every window reloads it */
async function accept(result: ApplyResult): Promise<void> {
  if (result.voiceInfo) await saveVoiceInfo(...result.voiceInfo);
  for (const { field, value } of result.accepted) {
    await invoke("settings_accept", { field, value });
    log(`[settings-file] applied ${field}`);
    const { storeKey } = fileSettings()[field];
    if (storeKey) notifySettingChanged(storeKey, FROM_SETTINGS_FILE);
  }
  for (const r of result.refused) log(`[settings-file] refused ${r.key} ${r.value}: ${problemText(r.problem)}`);
}

/** `app` is one object for as long as the page runs */
export function useSettingsFile<D extends ApplyDeps>(app: SettingsFileApp<D>) {
  const [recent, setRecent] = useState<FileNoteLine[]>([]);
  const [notes, setNotes] = useState<FileNoteLine[]>([]);
  const nextId = useRef(0);
  const reported = useRef(new Set<string>());
  const busy = useRef(Promise.resolve());

  const say = useCallback((lines: Omit<FileNoteLine, "id" | "at">[]) => {
    if (lines.length === 0) return;
    const at = Date.now();
    const entries = lines.map((l) => ({ ...l, id: ++nextId.current, at }));
    setRecent((prev) => [...[...entries].reverse(), ...prev].slice(0, RECENT_LIMIT));
    setNotes((prev) => [...prev, ...entries]);
    const ids = new Set(entries.map((e) => e.id));
    setTimeout(() => setNotes((prev) => prev.filter((n) => !ids.has(n.id))), NOTE_MS);
  }, []);

  const report = useCallback(
    (result: ApplyResult, withChanges: boolean) => {
      const lines: { text: string; problem: boolean }[] = [];
      if (withChanges) for (const c of result.changes) lines.push({ text: `${c.setting}: ${c.from} → ${c.to}`, problem: false });
      for (const r of result.refused) {
        lines.push({ text: t("settingsFileRefusedLine", [`${r.setting} (${r.key})`, r.value, problemMessage(r.problem), r.previous]), problem: true });
      }
      const fresh = (keys: string[]) => keys.filter((k) => !reported.current.has(k));
      const unknown = fresh(result.unknown);
      const secret = fresh(result.secret);
      for (const k of [...unknown, ...secret]) {
        reported.current.add(k);
        log(`[settings-file] ignored ${k}${secret.includes(k) ? " (looks like an API key; never read)" : ""}`);
      }
      if (unknown.length > 0) lines.push({ text: t("settingsFileIgnoredKeys", unknown.join(", ")), problem: false });
      if (secret.length > 0) lines.push({ text: t("settingsFileSecretKeys", secret.join(", ")), problem: true });
      say(lines);
    },
    [say],
  );

  const check = useCallback(
    async (doc: FileDoc, seen: FileDoc, applied: FileDoc) => {
      const [deps, voiceInfo] = await Promise.all([applyDeps().then(app.deps), loadVoiceInfo()]);
      return applyFileDoc(app.checks, doc, seen, applied, deps, voiceInfo);
    },
    [app],
  );

  const loading = useRef<Promise<void> | null>(null);

  /** At launch, before the folders and the settings are loaded. Outside the app it does nothing. Runs once even when
   * React runs the startup effect twice (StrictMode in dev) */
  const loadOnce = useCallback(async () => {
    const opened = await invoke<Opened | null>("settings_file_open").catch(() => null);
    if (!opened) return;
    let base: FileDoc = { ...defaultFileDoc(), ...withoutUnsetNulls(opened.applied) };
    // A null the schema doesn't allow is nothing saved: the value in use becomes the default, and a file holding it
    // is written again (the same as a key missing from the file)
    const fields = Object.keys(fileSettings());
    const nullApplied = fields.filter((f) => isUnsetNull(f, opened.applied[f]));
    const nullInFile = fields.filter((f) => isUnsetNull(f, opened.doc?.[f]));
    if (Object.keys(opened.applied).length === 0) {
      base = { ...(await fileDocFromStore()), ...(await app.earlierValues()) };
      log("[settings-file] taking the earlier settings");
    }
    for (const field of nullApplied) {
      await invoke("settings_accept", { field, value: base[field] });
      log(`[settings-file] ${field} was null in use: took the default`);
    }
    if (opened.state === "ok" && opened.doc) {
      const result = await check(withoutUnsetNulls(opened.doc), base, base);
      await accept(result);
      report(result, false);
    } else if (opened.state === "unreadable") {
      say([{ text: t("settingsFileUnreadable", [String(opened.line), String(opened.column)]), problem: true, unreadable: true }]);
    }
    await invoke("settings_file_fill", { values: base });
    for (const field of nullInFile) {
      await invoke("settings_set", { field, value: base[field] });
      log(`[settings-file] ${field} was null in the file: wrote the value in use`);
    }
  }, [app, check, report, say]);

  const load = useCallback(() => (loading.current ??= loadOnce()), [loadOnce]);

  const onEdited = useCallback(
    ({ doc, before }: { doc: FileDoc; before: FileDoc | null }) => {
      busy.current = busy.current.then(async () => {
        const applied = await readApplied();
        // Only the keys this edit changed: a refused value left in the file isn't refused again on the next edit
        const result = await check(doc, before ?? applied, applied);
        await accept(result);
        report(result, true);
      }).catch((e) => log(`[settings-file] failed to apply: ${String(e).slice(0, 120)}`));
    },
    [check, report],
  );

  useEffect(() => {
    const stops = [
      listenHere<{ doc: FileDoc; before: FileDoc | null }>("settings-file-edited", (e) => onEdited(e.payload)),
      listenHere<[number, number]>("settings-file-unreadable", (e) =>
        say([{ text: t("settingsFileUnreadable", [String(e.payload[0]), String(e.payload[1])]), problem: true, unreadable: true }]),
      ),
      listenHere("settings-file-invalid-kept", () => say([{ text: t("settingsFileInvalidKept"), problem: true, unreadable: true }])),
    ];
    return () => stops.forEach((p) => void p.then((f) => f()).catch(() => {}));
  }, [onEdited, say]);

  const dismissNotes = useCallback(() => setNotes([]), []);

  return { load, recent, notes, dismissNotes };
}
