// Settings kept in the app's store (lib/kv.ts: the settings file, or IndexedDB for what isn't a setting): watched folders,
// sound and readout settings, and the event log
import { invoke } from "@tauri-apps/api/core";
import { kvGet, kvPut } from "./kv";
import { isReadableDir, NativeDirectoryHandle } from "./native-fs";
import { AGENTS, agentOf, type AgentKind } from "./agents";
import { pathKey } from "./paths";
import { checkNewRoot, MAX_VOLUME, type VolumeKind } from "./settings-checks";
import { CONCIERGE_LOOKS, DEFAULT_CONCIERGE_LOOK, type ConciergeLook } from "./concierge-look";

export const KEY_ROOTS = "roots";
export const KEY_MUTED = "muted";
export const KEY_VOICE_ENABLED = "voiceEnabled";
export const KEY_VOICE_VOLUME = "voiceVolume";
export const KEY_CHIRP_VOLUME = "chirpVolume";
export const KEY_CONCIERGE_LOOK = "conciergeLook";
export const KEY_REPORTS_AUTO_OPEN = "reportsAutoOpen";
const KEY_OPEN_TAB = "openTab";

// The store itself (and kvDelete) is lib/kv.ts; re-exported for the callers that read settings from here
export { kvDelete, kvGet, kvPut } from "./kv";

// Which agent a watched folder belongs to (lib/agents.ts)
export type RootKind = AgentKind;
export interface RootEntry {
  id: string;
  kind: RootKind;
  label: string; // display name the user gives it (the folder name alone isn't enough to tell them apart)
  path: string; // absolute path of the watched folder
  // A folder always watched by default (~/.claude/projects etc.). Can't be removed and isn't put into the saved list
  builtin: boolean;
  // read handle built from path. Not persisted (saveRoots drops it and loadRoots rebuilds it)
  handle: NativeDirectoryHandle;
}

// Only what the user added is saved
type StoredRoot = Omit<RootEntry, "handle" | "builtin">;

interface DefaultRoot {
  key: string;
  kind: RootKind;
  path: string;
  exists: boolean;
}

// Where edited labels of default folders are saved (defaults aren't in the saved list, so they're kept separately). key → label
export const KEY_DEFAULT_ROOT_LABELS = "defaultRootLabels";

function withHandle(root: Omit<RootEntry, "handle">): RootEntry {
  return { ...root, handle: new NativeDirectoryHandle(root.path) };
}

/**
 * Watched folders = default folders (those that exist) + folders the user added.
 * Defaults are received from Rust on every launch (not saved). Entries that older versions saved with "auto-register on first
 * launch" and that match a default path are dropped and the list is saved again (no double watching). See docs/design/watched-folders.md "Watched folders"
 */
export async function loadRoots(): Promise<RootEntry[]> {
  // The standard folder of each agent; Rust only resolves them against the home directory
  const defaults = await invoke<DefaultRoot[]>("default_roots", {
    candidates: AGENTS.map((a) => ({ key: a.kind, kind: a.kind, rel: a.home })),
  });
  const labels = ((await kvGet(KEY_DEFAULT_ROOT_LABELS)) as Record<string, string> | undefined) ?? {};
  const builtins = defaults
    .filter((d) => d.exists)
    .map((d) =>
      withHandle({
        id: `default:${d.key}`,
        kind: d.kind,
        label: labels[d.key] ?? agentOf(d.kind).label,
        path: d.path,
        builtin: true,
      }),
    );

  const defaultPaths = new Set(defaults.map((d) => pathKey(d.path)));
  const saved = ((await kvGet(KEY_ROOTS)) as StoredRoot[] | undefined) ?? [];
  const added = saved.filter((root) => !defaultPaths.has(pathKey(root.path)));
  if (added.length !== saved.length) await kvPut(KEY_ROOTS, added);
  return [...builtins, ...added.map((root) => withHandle({ ...root, builtin: false }))];
}

/** Added folders go into the saved list; for defaults only the label is saved */
export async function saveRoots(roots: RootEntry[]): Promise<void> {
  const stored: StoredRoot[] = roots
    .filter((root) => !root.builtin)
    .map(({ id, kind, label, path }) => ({ id, kind, label, path }));
  const labels: Record<string, string> = {};
  for (const root of roots) {
    if (root.builtin) labels[root.id.replace(/^default:/, "")] = root.label;
  }
  await kvPut(KEY_ROOTS, stored);
  await kvPut(KEY_DEFAULT_ROOT_LABELS, labels);
}

/**
 * Opens the native folder picker and returns the chosen folder as a new root.
 * Returns "cancelled" on cancel, and "duplicate" for a folder that is already registered (including defaults).
 * Doesn't save. The caller must call saveRoots.
 */
export async function pickNewRoot(
  existing: RootEntry[],
  kind: RootKind,
): Promise<RootEntry | "duplicate" | "cancelled"> {
  const path = await invoke<string | null>("pick_folder", {
    defaultPath: `~/${agentOf(kind).home}`,
  });
  if (!path) return "cancelled";
  if (checkNewRoot(existing, path) === "duplicate") return "duplicate";
  return newRoot(existing, kind, path);
}

/** A folder added by the user from the picker. The label defaults to the agent's name, numbered when taken. Doesn't
 * check or save: the caller runs checkNewRoot and saveRoots */
function newRoot(existing: RootEntry[], kind: RootKind, path: string, label?: string): RootEntry {
  return withHandle({
    id: crypto.randomUUID(),
    kind,
    label: label?.trim() || nextAutomaticLabel(existing, kind),
    path,
    builtin: false,
  });
}

function nextAutomaticLabel(existing: StoredRoot[], kind: RootKind): string {
  const base = agentOf(kind).label;
  const labels = new Set(existing.map((root) => root.label));
  if (!labels.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`;
    if (!labels.has(candidate)) return candidate;
  }
}

/** Whether the folder can be read now. Returns "granted" if readable (the same value as tomarigi's queryPermission) */
export async function queryRead(root: RootEntry): Promise<PermissionState> {
  return (await isReadableDir(root.path)) ? "granted" : "denied";
}

/** Mute setting for chirps. Sound is on by default */
export async function loadMuted(): Promise<boolean> {
  return (await kvGet(KEY_MUTED)) === true;
}

export async function saveMuted(muted: boolean): Promise<void> {
  await kvPut(KEY_MUTED, muted);
}

/** Opt-in setting for event readout (speechSynthesis). Fully off by default (same off-by-default pattern as loadMuted) */
export async function loadVoiceEnabled(): Promise<boolean> {
  return (await kvGet(KEY_VOICE_ENABLED)) === true;
}

export async function saveVoiceEnabled(enabled: boolean): Promise<void> {
  await kvPut(KEY_VOICE_ENABLED, enabled);
}

/** A report's window opens by itself when it comes (docs/design/reports.md R17). Off by default */
export async function loadReportsAutoOpen(): Promise<boolean> {
  return (await kvGet(KEY_REPORTS_AUTO_OPEN)) === true;
}

export async function saveReportsAutoOpen(on: boolean): Promise<void> {
  await kvPut(KEY_REPORTS_AUTO_OPEN, on);
}

/** The concierge's look (docs/design/concierge.md "Concierge"). A saved value that isn't one of the looks falls back to the default */
export async function loadConciergeLook(): Promise<ConciergeLook> {
  const saved = await kvGet(KEY_CONCIERGE_LOOK);
  return CONCIERGE_LOOKS.includes(saved as ConciergeLook) ? (saved as ConciergeLook) : DEFAULT_CONCIERGE_LOOK;
}

export async function saveConciergeLook(look: ConciergeLook): Promise<void> {
  await kvPut(KEY_CONCIERGE_LOOK, look);
}

/** The open tab (docs/design/concierge.md "Concierge"), opened again after a relaunch. What was saved, as is: the caller reads it
 * (tabOf in perch/concierge-tab.ts) */
export async function loadOpenTab(): Promise<unknown> {
  return kvGet(KEY_OPEN_TAB);
}

export async function saveOpenTab(tab: string): Promise<void> {
  await kvPut(KEY_OPEN_TAB, tab);
}

/**
 * Volume of event readout (equivalent to SpeechSynthesisUtterance.volume) and of chirps (WebAudio synthesis in
 * lib/chirp.ts). The two are separate, independent settings, the same idea as separate SE/BGM volumes in games.
 * Range 0 to MAX_VOLUME[kind] (1 = 100%), default 1, 100% (so that for existing users "not set" keeps sounding as loud
 * as before; unlike loadMuted/loadVoiceEnabled this defaults to on instead of off). A saved value that is not a
 * number, is NaN, or is out of range (below 0 or above MAX_VOLUME[kind]) is treated as broken and falls back to 1.
 */
async function loadVolume(key: string, kind: VolumeKind): Promise<number> {
  const saved = await kvGet(key);
  if (typeof saved !== "number" || Number.isNaN(saved) || saved < 0 || saved > MAX_VOLUME[kind]) return 1;
  return saved;
}

export const loadVoiceVolume = () => loadVolume(KEY_VOICE_VOLUME, "voice");
export const saveVoiceVolume = (volume: number) => kvPut(KEY_VOICE_VOLUME, volume);
export const loadChirpVolume = () => loadVolume(KEY_CHIRP_VOLUME, "chirp");
export const saveChirpVolume = (volume: number) => kvPut(KEY_CHIRP_VOLUME, volume);

// History of fired event decisions (for debugging). A persistent log viewed in the debug log screen.
// The in-memory sessionEventCache has a 30-minute TTL and at most 30 entries and is lost on reload, so
// this is persisted separately so you can check later "did a done fire at this time". Not removed by TTL;
// only the last 500 entries are kept (the count limit is managed by the caller, lib/session-event-log.ts).
// The value type is owned by lib/session-event-log.ts (this is only the container)
const KEY_EVENT_LOG = "eventLog";

export async function loadEventLog<T>(): Promise<T[] | undefined> {
  return (await kvGet(KEY_EVENT_LOG)) as T[] | undefined;
}

export async function saveEventLog<T>(log: T[]): Promise<void> {
  await kvPut(KEY_EVENT_LOG, log);
}
