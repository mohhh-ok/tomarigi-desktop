// The keys of Tomarigi's settings file: the shared ones and its own (chirps, AI, the window mode, the concierge, the icon
// sets), and the check of each of its own (docs/design/settings-file.md "Settings file"). The same keys are in
// src-tauri/src/settings_tomarigi.rs
import { isRecord, trimmedStr } from "./agent-tail";
import { CONCIERGE_LOOKS, DEFAULT_CONCIERGE_LOOK, type ConciergeLook } from "./concierge-look";
import type { MessageName } from "./i18n";
import { ICON_SET_IDS, type IconSetId } from "./icon-set-store";
import { checkLocalAi, checkOption, checkProviderChoice } from "./settings-checks";
import {
  type ApplyDeps,
  type FieldCheck,
  type FileChange,
  listText,
  onOffCheck,
  optionCheck,
  type Say,
  SHARED_CHECKS,
  volumeCheck,
} from "./settings-file";
import {
  type FileSettings,
  nullableSetting,
  optionSetting,
  recordSetting,
  SHARED_SETTINGS,
  volumeSetting,
} from "./settings-file-fields";
import { DEFAULT_WINDOW_MODE, WINDOW_MODES, type WindowMode } from "./window-mode";

/** localAi comes before summaryProvider, so a file that sets up Local AI and chooses it in one save passes */
export const TOMARIGI_SETTINGS = {
  // The store has whether they are muted
  chirps: { storeKey: "muted", toFile: (v) => v !== true, fromFile: (v) => (typeof v === "boolean" ? !v : undefined) },
  chirpVolume: volumeSetting("chirpVolume"),
  readAloud: SHARED_SETTINGS.readAloud,
  readAloudVolume: SHARED_SETTINGS.readAloudVolume,
  readoutVoice: SHARED_SETTINGS.readoutVoice,
  localAi: nullableSetting("localAi"),
  summaryProvider: nullableSetting("aiProvider"),
  // Rust's (window.rs)
  windowMode: { toFile: (v) => v ?? DEFAULT_WINDOW_MODE, fromFile: (v) => v },
  conciergeLook: optionSetting("conciergeLook", DEFAULT_CONCIERGE_LOOK),
  iconSets: recordSetting("projectIconSets"),
  watchedFolders: SHARED_SETTINGS.watchedFolders,
  defaultFolderLabels: SHARED_SETTINGS.defaultFolderLabels,
  openReportsOnArrival: SHARED_SETTINGS.openReportsOnArrival,
  reportTextSize: SHARED_SETTINGS.reportTextSize,
  automaticUpdateChecks: SHARED_SETTINGS.automaticUpdateChecks,
} satisfies FileSettings;

export interface TomarigiDeps extends ApplyDeps {
  keySaved: { anthropic: boolean; openai: boolean };
}

const PROVIDERS = ["anthropic", "openai", "local"] as const;
const PROVIDER_NAME: Record<(typeof PROVIDERS)[number], string> = { anthropic: "Anthropic", openai: "OpenAI", local: "Local" };
const ICON_SET_TEXT: Record<IconSetId, MessageName> = {
  birds: "iconSetBirds",
  gnome: "iconSetGnome",
  cat: "iconSetCat",
  robot: "iconSetRobot",
  frog: "iconSetFrog",
};
const LOOK_TEXT: Record<ConciergeLook, MessageName> = { owl: "conciergeLookOwl", penguin: "conciergeLookPenguin", own: "conciergeLookOwn" };
const WINDOW_TEXT: Record<WindowMode, MessageName> = { floating: "windowModeFloating", normal: "windowModeNormal" };

const iconSetText = (say: Say, entry: { set: IconSetId } | undefined) => say(ICON_SET_TEXT[entry?.set ?? "birds"]);

export const TOMARIGI_CHECKS: { [field in keyof typeof TOMARIGI_SETTINGS]: FieldCheck<TomarigiDeps> } = {
  ...SHARED_CHECKS,
  chirps: onOffCheck(["soundEnableLabel"]),
  chirpVolume: volumeCheck(["soundEnableLabel", "voiceVolumeLabel"], "chirp"),
  localAi: {
    name: ["aiApiKeysHeading", "localAiHeading"],
    describe(v, { say }) {
      const c = v as { baseUrl: string; model: string } | null | undefined;
      return c ? `${c.baseUrl} ${c.model}` : say("settingsFileNotSet");
    },
    check({ raw, before, name, notSet, accept, refuse }) {
      if (raw === null) {
        accept(null, [{ setting: name, from: (before as { model?: string } | null)?.model ?? notSet, to: notSet }]);
        return;
      }
      const baseUrl = isRecord(raw) ? trimmedStr(raw.baseUrl) : undefined;
      const model = isRecord(raw) ? trimmedStr(raw.model) : undefined;
      if (baseUrl === undefined || model === undefined) {
        refuse("wrong-type");
        return;
      }
      const problem = checkLocalAi({ baseUrl, model });
      if (problem) refuse(problem);
      else accept({ baseUrl, model });
    },
  },
  summaryProvider: {
    name: ["aiApiKeysHeading"],
    describe: (p, { say }) =>
      typeof p === "string" && p in PROVIDER_NAME ? PROVIDER_NAME[p as keyof typeof PROVIDER_NAME] : say("settingsFileNotSet"),
    check({ raw, next, deps, accept, refuse }) {
      const problem =
        raw === null
          ? undefined
          : (checkOption(raw, PROVIDERS) ??
            checkProviderChoice(raw as (typeof PROVIDERS)[number], { ...deps.keySaved, local: isRecord(next.localAi) }));
      if (problem) refuse(problem);
      else accept(raw);
    },
  },
  windowMode: optionCheck(["windowModeHeading"], WINDOW_MODES, WINDOW_TEXT),
  conciergeLook: optionCheck(["conciergeName"], CONCIERGE_LOOKS, LOOK_TEXT),
  iconSets: {
    name: ["iconSetHeading"],
    describe: (v, { say }) =>
      listText(
        say,
        Object.values(isRecord(v) ? (v as Record<string, { set: IconSetId; label: string }>) : {}).map((e) => `${e.label}: ${iconSetText(say, e)}`),
      ),
    check({ raw, before: applied, field, say, entryName, accept, refuse }) {
      if (!isRecord(raw)) {
        refuse("wrong-type");
        return;
      }
      const before = (isRecord(applied) ? applied : {}) as Record<string, { set: IconSetId; label: string }>;
      const value: Record<string, { set: IconSetId; label: string }> = {};
      const changes: FileChange[] = [];
      for (const [slug, entry] of Object.entries(raw)) {
        const label = isRecord(entry) ? trimmedStr(entry.label) : undefined;
        const problem = !isRecord(entry) || label === undefined ? "wrong-type" : checkOption(entry.set, ICON_SET_IDS);
        if (problem) {
          refuse(problem, { name: label || slug, key: `${field}.${slug}`, value: entry, previous: iconSetText(say, before[slug]) });
          if (before[slug]) value[slug] = before[slug];
          continue;
        }
        const set = (entry as { set: IconSetId }).set;
        // birds is the default: choosing it removes the entry, as on the screen
        if (set !== "birds") value[slug] = { set, label: label! };
        const from = before[slug]?.set ?? "birds";
        if (from !== set) changes.push({ setting: entryName(label!), from: say(ICON_SET_TEXT[from]), to: say(ICON_SET_TEXT[set]) });
      }
      for (const [slug, entry] of Object.entries(before)) {
        if (!(slug in raw)) changes.push({ setting: entryName(entry.label), from: iconSetText(say, entry), to: iconSetText(say, undefined) });
      }
      accept(value, changes);
    },
  },
};
