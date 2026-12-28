// The settings file's keys and how each one stands for a value of the app's store (docs/design/settings-file.md "Settings file",
// Detailed design (a)). Pure conversions, both ways, so lib/kv.ts can keep the store's functions and callers as they
// are while the values live in the file. The keys every app has are here; an app's boot registers its whole table
// (docs/design/reports-app.md "The settings file without a window mode"). No Tauri imports: lib/kv.ts imports this
import { pathKey } from "./paths";
import { REPORTS_OPEN_BY_DEFAULT } from "./this-app";
import type { LocalTtsConfig, ReadoutVoice, TtsKind } from "./readout-voice";

export interface FileSetting {
  /** The store key it stands for. None for one that Rust holds by itself (the window mode) */
  storeKey?: string;
  /** The schema allows null ("not set"). Any other key read as null at launch is taken as nothing saved and written
   * again with its default */
  nullable?: true;
  /** A store value as the file writes it. `undefined` (nothing saved) writes the default the store's load gives */
  toFile(value: unknown): unknown;
  /** A file value (already checked) as the store's load expects it */
  fromFile(value: unknown, voiceInfo: Record<string, VoiceInfo>): unknown;
}

/** An app's keys, in the order an edit is applied */
export type FileSettings = Record<string, FileSetting>;

let registered: FileSettings | undefined;
let fieldOfStoreKey: Map<string, string>;

/** Once, by the app's boot, before the store is first read */
export function registerFileSettings(settings: FileSettings): void {
  registered = settings;
  fieldOfStoreKey = new Map(Object.entries(settings).flatMap(([field, s]) => (s.storeKey ? [[s.storeKey, field]] : [])));
}

export function fileSettings(): FileSettings {
  if (!registered) throw new Error("No settings are registered (registerFileSettings in the app's boot)");
  return registered;
}

/** The file's key that a store key's value lives under. None for what isn't in the file */
export function fieldOf(storeKey: string): string | undefined {
  fileSettings();
  return fieldOfStoreKey.get(storeKey);
}

/** The report windows' text sizes in percent (docs/design/reports.md R20). Rust has the same list (TEXT_SIZES in
 * src-tauri/src/report_text_size.rs), which acts on them */
export const REPORT_TEXT_SIZES = [80, 90, 100, 110, 125, 150, 175, 200] as const;
export const DEFAULT_REPORT_TEXT_SIZE = 100;
export const isReportTextSize = (v: unknown): v is number => (REPORT_TEXT_SIZES as readonly unknown[]).includes(v);

export interface FileServer {
  kind: TtsKind;
  baseUrl: string;
  voice: string;
  model?: string;
}

export interface FileReadoutVoice {
  source: "system" | "local";
  server?: FileServer;
}

export interface FileFolder {
  agent: string;
  path: string;
  label: string;
  id?: string;
}

/** What the readout voice's server says of a voice: kept beside the file, not in it (an agent would leave it stale) */
export interface VoiceInfo {
  voiceLabel?: string;
  speaker?: string;
  voicevoxCredit?: boolean;
}

export function voiceInfoKey(server: Pick<FileServer, "kind" | "baseUrl" | "voice">): string {
  return `${server.kind} ${server.baseUrl} ${server.voice}`;
}

/** The id of a folder an agent added without one: the same on every launch, without writing it back */
export function folderIdOf(folder: Pick<FileFolder, "id" | "path">): string {
  return folder.id && folder.id.trim() !== "" ? folder.id : `path:${pathKey(folder.path)}`;
}

function serverOf(local: LocalTtsConfig): FileServer {
  return {
    kind: local.kind,
    baseUrl: local.baseUrl,
    voice: local.voice,
    ...(local.kind === "openai" && local.model !== undefined && { model: local.model }),
  };
}

const asItIs = (value: unknown) => value;

export const onOffSetting = (storeKey: string, byDefault: boolean): FileSetting => ({
  storeKey,
  toFile: (v) => (byDefault ? v !== false : v === true),
  fromFile: (v) => (typeof v === "boolean" ? v : undefined),
});

/** A fraction in the store, a percent in the file */
export const volumeSetting = (storeKey: string): FileSetting => ({
  storeKey,
  toFile: (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) : 100),
  fromFile: (v) => (typeof v === "number" ? v / 100 : undefined),
});

export const optionSetting = (storeKey: string, byDefault: string): FileSetting => ({
  storeKey,
  toFile: (v) => v ?? byDefault,
  fromFile: asItIs,
});

export const nullableSetting = (storeKey: string): FileSetting => ({
  storeKey,
  nullable: true,
  toFile: (v) => v ?? null,
  fromFile: asItIs,
});

export const recordSetting = (storeKey: string): FileSetting => ({
  storeKey,
  toFile: (v) => (v && typeof v === "object" ? v : {}),
  fromFile: asItIs,
});

/** The keys every app's file has */
export const SHARED_SETTINGS = {
  readAloud: onOffSetting("voiceEnabled", false),
  readAloudVolume: volumeSetting("voiceVolume"),
  readoutVoice: {
    storeKey: "readoutVoice",
    toFile(value) {
      const v = value as ReadoutVoice | undefined;
      if (!v || typeof v !== "object") return { source: "system" };
      return { source: v.source === "local" ? "local" : "system", ...(v.local && { server: serverOf(v.local) }) };
    },
    fromFile(value, voiceInfo) {
      const v = value as FileReadoutVoice;
      const s = v.server;
      if (!s) return { source: v.source };
      const info = voiceInfo[voiceInfoKey(s)] ?? {};
      const local: LocalTtsConfig = {
        kind: s.kind,
        baseUrl: s.baseUrl,
        voice: s.voice,
        ...(info.voiceLabel && { voiceLabel: info.voiceLabel }),
        ...(info.speaker && { speaker: info.speaker }),
        ...(s.kind === "openai" && { model: s.model }),
        voicevoxCredit: s.kind === "voicevox" && info.voicevoxCredit === true,
      };
      return { source: v.source, local };
    },
  },
  watchedFolders: {
    storeKey: "roots",
    toFile(value) {
      const roots = Array.isArray(value) ? (value as { id: string; kind: string; label: string; path: string }[]) : [];
      return roots.map((r) => ({ agent: r.kind, path: r.path, label: r.label, id: r.id }));
    },
    fromFile: (value) => (value as FileFolder[]).map((f) => ({ id: folderIdOf(f), kind: f.agent, label: f.label, path: f.path })),
  },
  defaultFolderLabels: recordSetting("defaultRootLabels"),
  openReportsOnArrival: onOffSetting("reportsAutoOpen", REPORTS_OPEN_BY_DEFAULT),
  reportTextSize: {
    storeKey: "reportTextSize",
    toFile: (v) => (isReportTextSize(v) ? v : DEFAULT_REPORT_TEXT_SIZE),
    fromFile: (v) => (isReportTextSize(v) ? v : undefined),
  },
  automaticUpdateChecks: onOffSetting("automaticUpdateChecks", true),
} satisfies FileSettings;

export function toFile(field: string, value: unknown): unknown {
  return fileSettings()[field].toFile(value);
}

/** `null` / `undefined` read as nothing saved */
export function fromFile(field: string, value: unknown, voiceInfo: Record<string, VoiceInfo> = {}): unknown {
  return value === null || value === undefined ? undefined : fileSettings()[field].fromFile(value, voiceInfo);
}

/** A null the schema doesn't allow for the field (an earlier version wrote it for nothing saved): read as nothing saved */
export function isUnsetNull(field: string, value: unknown): boolean {
  const settings = fileSettings();
  return value === null && Object.hasOwn(settings, field) && !settings[field].nullable;
}

/** `doc` without the nulls of isUnsetNull */
export function withoutUnsetNulls<T extends Record<string, unknown>>(doc: T): T {
  return Object.fromEntries(Object.entries(doc).filter(([k, v]) => !isUnsetNull(k, v))) as T;
}

/** The file as it is with nothing saved: what the screen shows then */
export function defaultFileDoc(): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fileSettings()).map(([field, s]) => [field, s.toFile(undefined)]));
}

/** The info to keep beside the file when the store saves a readout voice */
export function voiceInfoOf(value: unknown): [string, VoiceInfo] | undefined {
  const local = (value as ReadoutVoice | undefined)?.local;
  if (!local) return undefined;
  return [
    voiceInfoKey(local),
    { voiceLabel: local.voiceLabel, speaker: local.speaker, voicevoxCredit: local.voicevoxCredit === true },
  ];
}

/** A key whose name looks like a secret: never read from the file */
export function looksSecret(key: string): boolean {
  return /^(api_?keys?|keys?|tokens?|secrets?|passwords?)$/i.test(key) || /([a-z0-9](Key|Token|Secret|Password)|[_-](key|token|secret|password))s?$/i.test(key) && !/^[a-z]+$/.test(key);
}
