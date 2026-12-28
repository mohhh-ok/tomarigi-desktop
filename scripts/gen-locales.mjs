// Script that generates public/_locales/<locale>/messages.json and src/lib/en-messages.json (the English one again).
// Writing JSON for 43 languages by hand easily leads to accidents where key sets or placeholders drift
// between locales, so translated strings are gathered by feature group in scripts/locales/*.mjs,
// and this file only loads each group and merges them into one table.
//
// Usage: node scripts/gen-locales.mjs
// When adding a new string key, write translations for all 43 locales in the matching group file (scripts/locales/*.mjs),
// and if needed append it to KEYS in this file (the order determines the field order of messages.json,
// so don't break the existing order). verify-locales.mjs detects omissions.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import bird from "./locales/bird.mjs";
import event from "./locales/event.mjs";
import perch from "./locales/perch.mjs";
import time from "./locales/time.mjs";
import setup from "./locales/setup.mjs";
import root from "./locales/root.mjs";
import sound from "./locales/sound.mjs";
import byok from "./locales/byok.mjs";
import voice from "./locales/voice.mjs";
import meta from "./locales/meta.mjs";
import iconset from "./locales/iconset.mjs";
import desktop from "./locales/desktop.mjs";
import window from "./locales/window.mjs";
import ask from "./locales/ask.mjs";
import concierge from "./locales/concierge.mjs";
import update from "./locales/update.mjs";
import localAi from "./locales/local-ai.mjs";
import readoutVoice from "./locales/readout-voice.mjs";
import settingsFile from "./locales/settings-file.mjs";
import requests from "./locales/requests.mjs";
import reports from "./locales/reports.mjs";
import closeRequests from "./locales/close-requests.mjs";
import reportAttachments from "./locales/report-attachments.mjs";
import reportsSettings from "./locales/reports-settings.mjs";
import conciergeImage from "./locales/concierge-image.mjs";
import reportLightbox from "./locales/report-lightbox.mjs";
import reportSearch from "./locales/report-search.mjs";
import reportButtons from "./locales/report-buttons.mjs";
import dotStatus from "./locales/dot-status.mjs";
import reportClose from "./locales/report-close.mjs";
import reportRead from "./locales/report-read.mjs";
import reportClosable from "./locales/report-closable.mjs";
import reportsPaste from "./locales/reports-paste.mjs";
import reportSecrets from "./locales/report-secrets.mjs";
import reportAnswers from "./locales/report-answers.mjs";
import reportSetup from "./locales/report-setup.mjs";
import hatobumi from "./locales-hatobumi.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "..", "public", "_locales");
// The words of the app with reports only (docs/design/reports-app.md "Languages (A14)"): ignored by git, as they are
// Tomarigi's but for its name and the messages of locales-hatobumi.mjs
const HATOBUMI_OUT_DIR = path.join(__dirname, "..", "public-hatobumi", "_locales");
// English again, for src/lib/i18n.ts to import: Vite warns on every page load about an import from public/
export const EN_IMPORT_FILE = path.join(__dirname, "..", "src", "lib", "en-messages.json");

// Merge the groups into one table. The same key appearing in two groups is an accident, so fail.
const GROUPS = { bird, event, perch, time, setup, root, sound, byok, voice, meta, iconset, desktop, window, ask, concierge, update, localAi, readoutVoice, settingsFile, requests, reports, closeRequests, reportAttachments, reportsSettings, conciergeImage, reportLightbox, reportSearch, reportButtons, dotStatus, reportClose, reportRead, reportClosable, reportsPaste, reportSecrets, reportAnswers, reportSetup };

const MERGED = {};
for (const [groupName, table] of Object.entries(GROUPS)) {
  for (const [key, byLocale] of Object.entries(table)) {
    if (Object.prototype.hasOwnProperty.call(MERGED, key)) {
      throw new Error(`duplicate key "${key}" (later group: ${groupName})`);
    }
    MERGED[key] = byLocale;
  }
}

// KEYS: decides the field order of messages.json. To avoid diffs against the existing messages.json,
// the order from before the refactor is preserved exactly. New keys are appended at the end.
export const KEYS = [
  "extDescription",
  "birdWorkingLabel",
  "birdDozingLabel",
  "loadingLabel",
  "setupIntro",
  "setupMovedFolderHint",
  "setupAddMoved",
  "setupMovedWith",
  "setupAddPress",
  "setupAddGoTo",
  "setupAddPick",
  "setupButton",
  "duplicateRootMessage",
  "saveFailedMessage",
  "reauthFailedMessage",
  "emptyNoSessions",
  "emptyNeedsReauth",
  "emptyNoEvents",
  "summonButton",
  "pipNote",
  "rootsHeading",
  "badgeNeedsReauth",
  "badgeUnreadable",
  "reauthButton",
  "editLabelButton",
  "removeButtonAria",
  "addRootButton",
  "rootLabelPlaceholder",
  "muteButtonAria",
  "unmuteButtonAria",
  "soundSettingsHeading",
  "sinceSeconds",
  "sinceMinutes",
  "sinceHoursMinutes",
  "eventFeedHeading",
  "eventStartedLabel",
  "eventDoneLabel",
  "eventClosedLabel",
  "eventMutedTitle",
  "byokApiKeyLabel",
  "byokApiKeySetLabel",
  "byokSaveButton",
  "byokDeleteButton",
  "byokTestButton",
  "byokTestingLabel",
  "byokTestResultSuccess",
  "byokTestNeedsKey",
  "byokTestFailedAuth",
  "byokTestFailedRateLimit",
  "byokTestFailedServer",
  "byokTestFailedNetwork",
  "byokTestFailedMalformed",
  "byokNoKeyMessage",
  "tabPerchLabel",
  "tabGardenLabel",
  "tabEventsLabel",
  "tabSettingsLabel",
  "voiceEnableLabel",
  "eventWaitingVoice",
  "aiApiKeyHeading",
  "voiceVolumeLabel",
  "soundEnableLabel",
  "iconSetHeading",
  "iconSetBirds",
  "iconSetGnome",
  "iconSetCat",
  "iconSetRobot",
  "iconSetFrog",
  "iconSetEmpty",
  "iconSetUseButton",
  "closeButtonAria",
  "openAiApiKeyHeading",
  "byokUseForSummaryLabel",
  "aiApiKeysHeading",
  "aiApiKeysDescription",
  "rootDefaultBadge",
  "windowModeHeading",
  "windowModeFloating",
  "windowModeNormal",
  "birdWaitingLabel",
  "askingBadgeTitle",
  "angerBadgeTitle",
  "bubblePlanApproval",
  "bubbleBlockedCall",
  "birdWatchingLabel",
  "watchingPeersTitle",
  "byokReplaceButton",
  "byokSaveFailedMessage",
  "quotedSnippet",
  "hideWindowButtonLabel",
  "byokStoreUnavailable",
  "voiceUnavailable",
  "voiceVolumeCapped",
  "conciergeName",
  "conciergeTitle",
  "conciergeSettingsNote",
  "conciergeLookOwl",
  "conciergeLookPenguin",
  "updatesHeading",
  "updatesAutomaticChecks",
  "updatesCurrentVersion",
  "updatesCheckButton",
  "updatesChecking",
  "updatesUpToDate",
  "updatesCheckFailed",
  "updatesInstallButton",
  "updatesRestartNote",
  "updatesDownloading",
  "updatesInstalling",
  "updatesInstallFailed",
  "localAiHeading",
  "localAiDescription",
  "localAiBaseUrlLabel",
  "localAiModelLabel",
  "localAiModelsLoading",
  "localAiModelsFailed",
  "localAiReloadModels",
  "localAiUrlInvalid",
  "localAiChangeButton",
  "localAiTestUnreachable",
  "cancelButton",
  "localAiNeedsModel",
  "aiUserMessagesNote",
  "retiredKeyNote",
  "gardenArrange",
  "conciergeOnlyHidden",
  "conciergeOnlyWaiting",
  "conciergeSummarySuggestions",
  "conciergeSummaryNow",
  "conciergeSummaryGone",
  "conciergeSummaryAlsoWatching",
  "conciergeSummaryResult",
  "conciergeSummaryMore",
  "conciergeSetupNeeds",
  "conciergeSetupFree",
  "conciergeSetupButton",
  "readoutVoiceLabel",
  "readoutVoiceSystem",
  "readoutVoiceLocal",
  "readoutKindLabel",
  "readoutKindOpenAi",
  "readoutKindVoicevox",
  "readoutVoiceNameLabel",
  "readoutListFailed",
  "readoutNeedsVoice",
  "readoutNeedsModel",
  "readoutVoicevoxJaOnly",
  "readoutFallbackNote",
  "readoutFallbackNoSystem",
  "readoutTestButton",
  "readoutTestingLabel",
  "readoutTestOk",
  "readoutTestSlow",
  "readoutTestUnreachable",
  "readoutTestWrongServer",
  "readoutTestNoVoice",
  "readoutTestTimeout",
  "readoutTestServerError",
  "readoutTestAudio",
  "readoutTestSample",
  "readoutTestSampleJa",
  "readoutNeedsReadAloud",
  "settingsFileHeading",
  "settingsFileDescription",
  "settingsFileCopyPath",
  "settingsFileRevealMac",
  "settingsFileRevealWindows",
  "settingsFileRevealLinux",
  "settingsFileAgentHeading",
  "settingsFileAgentHint",
  "settingsFileCopyInstructions",
  "settingsFileInstructions",
  "settingsFileRecentHeading",
  "settingsFileNoteTitle",
  "settingsFileUnreadableTitle",
  "settingsFileRefusedLine",
  "settingsFileUnreadable",
  "settingsFileInvalidKept",
  "settingsFileIgnoredKeys",
  "settingsFileSecretKeys",
  "settingsFileMcpRemoved",
  "settingsFileMcpRemovedWhy",
  "settingsFileMcpRemoveHint",
  "settingsFileMcpRemoveOther",
  "settingsFileCopyCommand",
  "settingsFileCloseNote",
  "settingsProblemNoServer",
  "settingsProblemNoKey",
  "settingsProblemLocalNotSetUp",
  "settingsProblemVolumeRange",
  "settingsProblemVoiceVolumeRange",
  "settingsProblemPathNotAbsolute",
  "settingsProblemNetworkPath",
  "settingsProblemNotReadable",
  "settingsProblemLabelEmpty",
  "settingsProblemBuiltin",
  "settingsProblemUnknownOption",
  "settingsProblemWrongType",
  "settingsFileNoteDismiss",
  "settingsFileCopied",
  "settingsFileOn",
  "settingsFileOff",
  "settingsFileNotSet",
  "tabRequestsLabel",
  "requestStuck",
  "requestUnknown",
  "requestCalledOff",
  "requestSessionEnded",
  "requestSessionEndedShort",
  "requestMarkedDone",
  "requestMarkDoneButton",
  "requestRemoveButton",
  "requestsEmpty",
  "requestsSetupNote",
  "aiRequestsNote",
  "requestEarlier",
  "requestUnknownReason",
  "requestSessionState",
  "reportCame",
  "closeRequestChecking",
  "closeRequestReady",
  "closeRequestClosable",
  "closeRequestClosableLink",
  "closeRequestNotYet",
  "closeRequestNoAnswer",
  "reportBoxConfirm",
  "reportBoxCopy",
  "reportBoxCopyFailed",
  "reportBoxKeys",
  "reportBoxLabel",
  "reportCommentPlaceholder",
  "reportCommentsHeading",
  "reportCommentsEmpty",
  "reportEdit",
  "reportDelete",
  "reportDeleted",
  "reportUndo",
  "reportDone",
  "reportNoteLabel",
  "reportSend",
  "reportSendHintEmpty",
  "reportSendHint",
  "reportGoToPane",
  "reportClosePane",
  "reportClosePaneFailed",
  "reportCloseRequest",
  "reportCloseRequestHint",
  "reportQuoteShow",
  "reportCloseAsk",
  "reportCloseAskDetail",
  "reportDiscard",
  "reportKeepWriting",
  "reportWithdrawn",
  "reportWithdrawnDetail",
  "reportSendFailed",
  "reportSendFailedDetail",
  "reportSaveFailed",
  "reportSaveFailedDetail",
  "reportCopyAll",
  "reportCopied",
  "reportClose",
  "reportImage",
  "reportMediaWhyMissing",
  "reportMediaWhyNotMedia",
  "reportMediaWhyTooLargeImage",
  "reportMediaWhyTooLargeMedia",
  "reportMediaWhyTotalImages",
  "reportMediaWhyTotal",
  "reportMediaWhyDownloadFailed",
  "reportMediaWhyTimeoutImage",
  "reportMediaWhyTimeoutMedia",
  "reportMediaWhyUnsupported",
  "reportMediaWhyOutside",
  "reportMediaWhyRedirect",
  "reportMediaWhySignIn",
  "reportMediaWhyPlaceChanged",
  "reportMediaWhyUnreadable",
  "reportMediaWhyUnplayable",
  "reportRemoteWhyMissing",
  "reportRemoteWhyNotMedia",
  "reportRemoteWhyTooLargeImage",
  "reportRemoteWhyTooLargeMedia",
  "reportRemoteWhyTotalImages",
  "reportRemoteWhyTotal",
  "reportRemoteWhyDownloadFailed",
  "reportRemoteWhyTimeoutImage",
  "reportRemoteWhyTimeoutMedia",
  "reportRemoteWhyUnsupported",
  "reportRemoteWhyOutside",
  "reportRemoteWhyRedirect",
  "reportRemoteWhySignIn",
  "reportRemoteWhyPlaceChanged",
  "reportRemoteWhyUnreadable",
  "reportRemoteWhyUnplayable",
  "reportRemoteLabel",
  "reportRemoteCount",
  "reportRemoteExplain",
  "reportRemoteHostSep",
  "reportRemoteLocal",
  "reportRemoteNetwork",
  "reportRemoteUnknown",
  "reportRemoteShow",
  "reportRemoteFetching",
  "reportRemoteStop",
  "reportRemoteStopNote",
  "reportRemoteFailed",
  "reportRemoteRetry",
  "reportRemoteRetryable",
  "reportRemoteAskHow",
  "reportRemoteAddresses",
  "reportGone",
  "reportNoteEnterSends",
  "reportListHeading",
  "reportListOpen",
  "reportListWriting",
  "reportListWithdrawn",
  "reportSendHintNext",
  "reportCloseThis",
  "reportListSent",
  "reportListAskedToClose",
  "reportListClosed",
  "reportListClose",
  "reportSessionFrom",
  "reportOpenSession",
  "reportSessionEnded",
  "reportSessionUnknown",
  "reportWentApp",
  "reportWentNone",
  "reportWentPermission",
  "reportOpenSettings",
  "reportAttach",
  "reportAttachRemove",
  "reportAttachPickFiles",
  "reportAttachPickFolders",
  "reportAttachFiles",
  "reportAttachCopying",
  "reportAttachTooLarge",
  "reportAttachTotal",
  "reportAttachUnreadable",
  "reportCopyAllAttachments",
  "reportCopyAllAttachmentsGone",
  "reportAttachDropComment",
  "reportAttachDropNewComment",
  "reportQuoteImage",
  "reportQuoteVideo",
  "reportQuoteAudio",
  "reportAttachDropNote",
  "reportMediaDragLabel",
  "reportMediaDragLabelAll",
  "reportMediaDragLabelOut",
  "reportCommentsMediaDrag",
  "reportCommentsMediaDragOut",
  "reportAttachNotSent",
  "reportsSettingsHeading",
  "reportsSettingsAbout",
  "reportsSettingsRegisterHint",
  "reportsSettingsReceiveHint",
  "reportsSettingsHowToAsk",
  "reportsSkillMissing",
  "reportsSkillOurs",
  "reportsSkillJustRegistered",
  "reportsSkillOtherBuild",
  "reportsSkillOtherApp",
  "reportsSkillJustReceived",
  "reportsSkillComesHere",
  "reportsSkillFromNewConversations",
  "reportsSkillOffNote",
  "reportsSkillOffRemoves",
  "reportsSkillNeither",
  "reportsSkillBroken",
  "reportsSkillForeign",
  "reportsSkillNotInstalled",
  "reportsSkillRegister",
  "reportsSkillReplace",
  "reportsSkillReceive",
  "reportsSkillUnregister",
  "reportsSkillFailed",
  "reportsAttachmentsHeading",
  "reportsAttachmentsKept",
  "reportsAttachmentsClear",
  "reportsAttachmentsCleared",
  "reportsAttachmentsNone",
  "reportsAutoOpenLabel",
  "reportsAutoOpenNote",
  "reportsPasteCopy",
  // The concierge's own image (issue #42), in the order of its group file
  ...Object.keys(conciergeImage),
  "reportMediaEnlarge",
  "reportLightboxClose",
  "reportLightboxActualSize",
  "reportLightboxFit",
  "reportLightboxPrev",
  "reportLightboxNext",
  "reportLightboxPosition",
  "reportLightboxFailed",
  ...Object.keys(reportSearch),
  ...Object.keys(reportButtons),
  ...Object.keys(dotStatus),
  ...Object.keys(reportClose),
  ...Object.keys(reportRead),
  ...Object.keys(reportClosable),
  ...Object.keys(reportsPaste),
  ...Object.keys(reportSecrets),
  "reportAnswersHeading",
  "reportAnswerChecking",
  "reportAnswerClosable",
  "reportAnswerNotYet",
  "reportAnswerNone",
  "reportAnswerGo",
  "reportAnswerClose",
  "reportAnswerCloseFailed",
  "reportAnswerTakeAway",
  "reportEmptyHeading",
  "reportEmptyHow",
  "reportEmptyRequest",
  "reportEmptyNotComing",
  "reportEmptySettings",
  "reportListOpenAnswers",
  "reportAnswerDismiss",
  "reportAnswerCloseYourself",
  "reportNotReadyHeading",
  "reportNotReadyTurnOn",
  "reportNotReadyElsewhere",
  "reportNotReadyNoAgent",
  "reportNotReadyOpen",
  "reportSetupHeading",
  "reportSetupAbout",
  "reportSetupTurnOn",
  "reportSetupSkill",
  "reportSetupSession",
  "reportSetupTry",
  "reportSetupPlace",
  "reportSetupIconMac",
  "reportSetupIconTray",
  "reportSetupDone",
  "reportSetupInstall",
  "reportSetupInstallNote",
  "reportsAutoOpenOff",
  "reportsAutoOpenOffNoIcon",
  "loginStartLabel",
  "loginStartNote",
  "loginStartMac",
  "reportSetupNotComing",
  "reportSetupExtension",
  "reportSetupExtensionName",
  "reportSetupMacAsks",
  "readAloudHeading",
  "readAloudAbout",
  "foldersAbout",
  "quitApp",
];

// Consistency check between KEYS and the group files (error immediately if a key is missing on either side).
{
  const inKeys = new Set(KEYS);
  const inGroups = new Set(Object.keys(MERGED));
  for (const k of inKeys) {
    if (!inGroups.has(k)) throw new Error(`KEYS has "${k}" but no group defines it`);
  }
  for (const k of inGroups) {
    if (!inKeys.has(k)) throw new Error(`group defines "${k}" but KEYS does not list it`);
  }
}

// key name → placeholder name → positional argument. Shared by all locales (doesn't depend on the language of the text).
export const PLACEHOLDERS = {
  conciergeImageKept: { look: "$1" },
  reportsSkillOtherApp: { app: "$1", button: "$2" },
  reportsSkillJustReceived: { app: "$1" },
  reportsSkillOffNote: { button: "$1" },
  reportsSkillOffRemoves: { button: "$1" },
  setupAddPress: { button: "$1" },
  setupAddGoTo: { folder: "$1" },
  setupAddPick: { folder: "$1" },
  foldersAbout: { section: "$1" },
  reportsSkillNeither: { app: "$1" },
  reportsPasteNeedsRegister: { button: "$1" },
  reportsPasteNeedsReceive: { agent: "$1", button: "$2" },
  readoutTestOk: { seconds: "$1" },
  sinceSeconds: { count: "$1" },
  sinceMinutes: { count: "$1" },
  sinceHoursMinutes: { hours: "$1", minutes: "$2" },
  eventWaitingVoice: { project: "$1" },
  quotedSnippet: { snippet: "$1" },
  updatesCurrentVersion: { version: "$1" },
  updatesInstallButton: { version: "$1" },
  iconSetUseButton: { set: "$1" },
  conciergeOnlyHidden: { count: "$1" },
  conciergeOnlyWaiting: { count: "$1" },
  conciergeSummaryMore: { count: "$1" },
  conciergeSummaryNow: { state: "$1" },
  conciergeSummaryAlsoWatching: { state: "$1" },
  requestSessionState: { state: "$1" },
  reportCame: { name: "$1" },
  reportListHeading: { count: "$1" },
  reportListOpen: { count: "$1" },
  reportListSent: { title: "$1" },
  reportListSessionClosed: { title: "$1" },
  reportListAskedToClose: { title: "$1" },
  reportSessionFrom: { name: "$1", time: "$2" },
  reportListClosed: { title: "$1" },
  reportRowClose: { title: "$1" },
  reportCloseAllAsk: { count: "$1" },
  reportCloseAllDetailWritten: { count: "$1" },
  closeRequestChecking: { name: "$1" },
  closeRequestReady: { name: "$1" },
  closeRequestClosable: { name: "$1" },
  closeRequestClosableLink: { name: "$1" },
  closeRequestNotYet: { name: "$1", reason: "$2" },
  closeRequestNoAnswer: { name: "$1" },
  reportImage: { alt: "$1" },
  reportQuoteImage: { name: "$1" },
  reportQuoteVideo: { name: "$1" },
  reportQuoteAudio: { name: "$1" },
  reportLightboxPosition: { current: "$1", total: "$2" },
  reportSearchCount: { current: "$1", total: "$2" },
  reportRemoteCount: { count: "$1" },
  reportRemoteShow: { count: "$1" },
  reportRemoteRetry: { hosts: "$1" },
  reportRemoteFetching: { done: "$1", total: "$2" },
  reportRemoteFailed: { count: "$1", total: "$2" },
  reportAttachRemove: { name: "$1" },
  reportAttachFiles: { count: "$1" },
  reportAttachTooLarge: { name: "$1" },
  reportAttachTotal: { name: "$1" },
  reportAttachUnreadable: { name: "$1" },
  reportCopyAllAttachments: { names: "$1" },
  settingsFileInstructions: { readme: "$1" },
  reportsAttachmentsCleared: { count: "$1" },
  settingsFileRefusedLine: { setting: "$1", value: "$2", reason: "$3", previous: "$4" },
  settingsFileUnreadable: { line: "$1", column: "$2" },
  settingsFileIgnoredKeys: { keys: "$1" },
  settingsFileSecretKeys: { keys: "$1" },
  reportSecretReaders: { names: "$1", chars: "$2" },
  reportSecretSaved: { read: "$1" },
  reportSecretNotSent: { label: "$1" },
  reportSecretWhyLine: { line: "$1" },
  reportSecretLineShares: { key: "$1" },
  reportSecretNoCommonForm: { chars: "$1" },
  reportSecretCopySaved: { label: "$1", file: "$2", key: "$3" },
  reportSecretCopyMissing: { label: "$1", file: "$2", key: "$3" },
  reportAnswerNotYet: { reason: "$1" },
  reportEmptyNotComing: { settings: "$1" },
  reportEmptySettings: { section: "$1" },
  reportListOpenAnswers: { count: "$1", answers: "$2" },
  reportNotReadyTurnOn: { section: "$1", button: "$2" },
  reportSetupTurnOn: { button: "$1" },
  reportSetupInstallNote: { button: "$1" },
  reportSetupExtensionName: { app: "$1" },
  reportSetupSkill: { app: "$1" },
  reportSetupPlace: { path: "$1" },
  reportNotReadyElsewhere: { app: "$1", section: "$2", button: "$3" },
};

// default_locale. English is the fallback for users of unsupported languages.
export const DEFAULT_LOCALE = "en";

// The locale list is derived assuming meta's extDescription exists for every locale
// (if the group files are inconsistent, buildMessagesJson throws for the individual locale).
export const LOCALES = Object.keys(MERGED[KEYS[0]]);

// TRANSLATIONS: locale → key → text. Exposes a per-locale view, compatible with the existing API.
export const TRANSLATIONS = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    Object.fromEntries(KEYS.map((key) => [key, MERGED[key][locale]])),
  ]),
);

export function buildMessagesJson(locale) {
  const messages = TRANSLATIONS[locale];
  if (!messages) throw new Error(`no translations for locale "${locale}"`);
  const out = {};
  for (const key of KEYS) {
    const text = messages[key];
    if (typeof text !== "string") {
      throw new Error(`locale "${locale}" is missing key "${key}"`);
    }
    // A $NAME$ that PLACEHOLDERS doesn't declare is shown as is on screen, so stop here
    for (const [, name] of text.matchAll(/\$([A-Za-z_]+)\$/g)) {
      if (!PLACEHOLDERS[key] || !(name.toLowerCase() in PLACEHOLDERS[key])) {
        throw new Error(`locale "${locale}" key "${key}" uses $${name}$, which PLACEHOLDERS doesn't declare`);
      }
    }
    const entry = { message: text };
    if (PLACEHOLDERS[key]) {
      entry.placeholders = Object.fromEntries(
        Object.entries(PLACEHOLDERS[key]).map(([name, content]) => [name, { content }]),
      );
    }
    out[key] = entry;
  }
  return out;
}

/** Hatobumi's. "tomarigi-report" stays, the skill's name in both apps */
export function buildHatobumiMessagesJson(locale) {
  return Object.fromEntries(
    Object.entries(buildMessagesJson(locale)).map(([key, entry]) => {
      return [key, { ...entry, message: (hatobumi[key]?.[locale] ?? entry.message).replace(/tomarigi(?!-report)/gi, "Hatobumi") }];
    }),
  );
}

/** Written only when it differs: a dev server running on the folder reloads the page on a write */
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) fs.writeFileSync(file, text);
}

/** The text written to messages.json; tests/locales-generated.test.ts compares the committed files with it */
export function messagesJsonText(json) {
  return JSON.stringify(json, null, 2) + "\n";
}

// The only source of truth for strings is scripts/locales/*.mjs. messages.json under public/_locales/
// and src/lib/en-messages.json are generated, so don't edit them directly (put edits in the group files and run gen:locales).
function main() {
  const locales = Object.keys(TRANSLATIONS);
  for (const locale of locales) {
    write(path.join(OUT_DIR, locale, "messages.json"), messagesJsonText(buildMessagesJson(locale)));
    write(path.join(HATOBUMI_OUT_DIR, locale, "messages.json"), messagesJsonText(buildHatobumiMessagesJson(locale)));
  }
  write(EN_IMPORT_FILE, messagesJsonText(buildMessagesJson("en")));
  console.log(`Generated ${locales.length} locales: ${locales.join(", ")}`);
}

// ESM: generate only when this file is run directly (not when imported from
// gen-locales.test.mjs etc.).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
