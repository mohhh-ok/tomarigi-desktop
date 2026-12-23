// Secret fields of a report (docs/design/reports.md "Secret fields (#85)"): the parts without DOM. What is entered is
// judged here as it is typed, without sending it anywhere; Rust judges it again when it is saved (env_file.rs), and
// tests/fixtures/reports/secret-values.json keeps the two alike

import type { Token } from "markdown-it";
import type { MessageName } from "./i18n";
import type { SecretTarget } from "./report-buttons";
import { reportMarkdown } from "./report-media";

/** report_secrets.rs `Look`: a field, and what saving it would do now */
export interface SecretLook {
  label: string;
  file: string;
  key: string;
  saved: boolean;
  path?: string;
  act?: SecretAct;
  why?: SecretWhy;
  line?: number;
  cause?: LineCause;
  outside: boolean;
  git?: "could" | "unknown";
  shMisreads: boolean;
}

export type SecretAct = "add" | "fill" | "replace" | "create";
export type LineCause = "notAssignment" | "quote" | "backslash" | "sharesLine" | "characters";
/** The agent wrote the marker wrong: only it can mend it */
export type MarkerWhy = "malformed" | "hiddenCharacter" | "relativePath" | "badKey";
export type FileWhy =
  | "noHome"
  | "hiddenInPath"
  | "noFolder"
  | "brokenLink"
  | "notFile"
  | "startupFile"
  | "notKeyValue"
  | "tooLarge"
  | "cantRead"
  | "cantWrite"
  | "otherUser"
  | "hardLink";
export type SecretWhy = MarkerWhy | FileWhy;
/** Why a save was refused, beside what the look says of the file */
export type SaveWhy = SecretWhy | SecretRefused | "changed" | "failed";

/** report_secrets.rs `Saved`; `fields` is empty when they couldn't be looked at */
export interface SecretSaved {
  saved: boolean;
  why?: SaveWhy;
  fields: SecretLook[];
}

export interface SecretField {
  label: string;
  target?: SecretTarget;
}

/** The report's secret fields in the order they are drawn: a marker in an image's alt text isn't */
export function secretsIn(markdown: string): SecretField[] {
  if (!markdown.includes(":secret[")) return [];
  return (reportMarkdown().parse(markdown, {}) as Token[])
    .flatMap((block) => block.children ?? [])
    .filter((token) => token.type === "report_secret")
    .map((token) => ({ label: token.content, target: (token.meta as { target?: SecretTarget }).target }));
}

/** Each drawn field with what the app says of it. One the app read differently can't be used, as it would save
 * somewhere the page doesn't show */
export function looksOf(fields: readonly SecretField[], looks: readonly SecretLook[]): SecretLook[] {
  return fields.map(({ label, target }, i) => {
    const look = looks[i];
    const { file, key } = target ?? { file: "", key: "" };
    if (look && look.label === label && look.file === file && look.key === key) return look;
    return { label, file, key, saved: false, why: "malformed", outside: false, shMisreads: false };
  });
}

export interface Said {
  key: MessageName;
  args?: string[];
}

const MARKER_WHY: Record<MarkerWhy, MessageName> = {
  malformed: "reportSecretWhyMalformed",
  hiddenCharacter: "reportSecretWhyHiddenCharacter",
  relativePath: "reportSecretWhyRelativePath",
  badKey: "reportSecretWhyBadKey",
};
const FILE_WHY: Record<Exclude<FileWhy, "notKeyValue">, MessageName> = {
  noHome: "reportSecretWhyNoHome",
  hiddenInPath: "reportSecretWhyHiddenCharacter",
  noFolder: "reportSecretWhyNoFolder",
  brokenLink: "reportSecretWhyBrokenLink",
  notFile: "reportSecretWhyNotFile",
  startupFile: "reportSecretWhyStartupFile",
  tooLarge: "reportSecretWhyTooLarge",
  cantRead: "reportSecretWhyCantRead",
  cantWrite: "reportSecretWhyCantWrite",
  otherUser: "reportSecretWhyOtherUser",
  hardLink: "reportSecretWhyHardLink",
};
const LINE_CAUSE: Record<LineCause, MessageName> = {
  notAssignment: "reportSecretLineNotAssignment",
  quote: "reportSecretLineQuote",
  backslash: "reportSecretLineBackslash",
  sharesLine: "reportSecretLineShares",
  characters: "reportSecretLineCharacters",
};

/** Why a field can't be used, for the user */
export function whyOf({ why, line, cause, key }: Pick<SecretLook, "why" | "line" | "cause" | "key">): Said[] {
  if (!why) return [];
  if (why in MARKER_WHY) return [{ key: MARKER_WHY[why as MarkerWhy] }, { key: "reportSecretTellAi" }];
  if (why !== "notKeyValue") return [{ key: FILE_WHY[why as keyof typeof FILE_WHY] }];
  return [
    { key: "reportSecretWhyLine", args: [String(line ?? 1)] },
    { key: LINE_CAUSE[cause ?? "notAssignment"], ...(cause === "sharesLine" && { args: [key] }) },
    { key: "reportSecretMendLine" },
  ];
}

const REFUSED: Record<Exclude<SecretRefused, "noCommonForm" | "empty">, MessageName> = {
  lineBreak: "reportSecretLineBreak",
  controlCharacter: "reportSecretControlCharacter",
  endsInBackslash: "reportSecretEndsInBackslash",
};

/** Why what is entered wasn't saved. None for what the look already says of the file. `act`: what a save would do now */
export function refusalOf(why: SaveWhy, value: string, act?: SecretAct): Said | null {
  if (why === "changed") return { key: act === "replace" ? "reportSecretChangedReplace" : "reportSecretChanged" };
  if (why === "failed") return { key: "reportSecretFailed" };
  if (why === "noCommonForm") return { key: "reportSecretNoCommonForm", args: [clashing(value).join(" ")] };
  return why in REFUSED ? { key: REFUSED[why as keyof typeof REFUSED] } : null;
}

const cautionsOf = (look: SecretLook) => [look.outside && "outside", look.git, look.shMisreads && "sh"].filter(Boolean);

/** Whether a save would now go elsewhere than the user was shown, or has a caution that wasn't shown */
export function strayed(shown: SecretLook | undefined, now: SecretLook | undefined): boolean {
  if (!shown || !now || shown.path !== now.path) return true;
  const known = cautionsOf(shown);
  return cautionsOf(now).some((c) => !known.includes(c));
}

/** Who reads the value otherwise than it was entered, by the names people know them by, and what in it causes that */
export function misreaders(value: string): { names: string[]; characters: string[] } {
  const judged = judgeSecret(value);
  const differs = "differs" in judged ? judged.differs : [];
  const characters = new Set<string>();
  if (differs.includes("bun")) characters.add("$");
  if (differs.includes("python-dotenv")) characters.add(/\$\{[^}]*\}/.test(value) && !value.includes("'") ? "$" : "\\");
  return { names: differs.map((d) => (d === "bun" ? "Bun (JavaScript)" : "python-dotenv (Python)")), characters: [...characters] };
}

export type SecretRefused = "empty" | "lineBreak" | "controlCharacter" | "endsInBackslash" | "noCommonForm";
export type EnvReader = "bun" | "python-dotenv";

/** Why a secret can't be written, or which readers would read it differently from what was entered */
export function judgeSecret(value: string): { refused: SecretRefused } | { differs: EnvReader[] } {
  if (!value) return { refused: "empty" };
  if (/[\r\n]/.test(value)) return { refused: "lineBreak" };
  if (/[\0-\x08\x0b-\x1f\x7f-\x9f]/.test(value)) return { refused: "controlCharacter" };
  if (value.endsWith("\\")) return { refused: "endsInBackslash" };
  if (/^[\w\-./:@%+=,]+$/.test(value) && !value.startsWith("=") && !value.includes(":=")) return { differs: [] };
  if (!value.includes("'")) {
    const bun = /\$[A-Za-z0-9_{]|\\\$/.test(value);
    const python = /\\\\|\$\{[^}]*\}/.test(value);
    return { differs: [...(bun ? (["bun"] as const) : []), ...(python ? (["python-dotenv"] as const) : [])] };
  }
  if (clashing(value).length) return { refused: "noCommonForm" };
  return { differs: /\\[abftv']/.test(value) ? ["python-dotenv"] : [] };
}

/** The characters that can't stand together with a `'` as they do in the value, to name in the message */
export function clashing(value: string): string[] {
  const found: string[] = [];
  if (value.includes('"')) found.push('"');
  if (value.includes("`")) found.push("`");
  if (/\$[^ ]/.test(value)) found.push("$");
  if (/\\[nr$\\"`]/.test(value)) found.push("\\");
  return found;
}

/** Pasted text without the line breaks at its end; null when it has another one */
export function pastedSecret(text: string): string | null {
  const one = text.replace(/[\r\n]+$/, "");
  return /[\r\n]/.test(one) ? null : one;
}
