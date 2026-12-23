// Secret fields of a report (docs/design/reports.md "Secret fields (#85)"): the parts without DOM. What is entered is
// judged here as it is typed, without sending it anywhere; Rust judges it again when it is saved (env_file.rs), and
// tests/fixtures/reports/secret-values.json keeps the two alike

/** reports.rs `Look`: a field, and what saving it would do now */
export interface SecretLook {
  label: string;
  file: string;
  key: string;
  saved: boolean;
  path?: string;
  act?: SecretAct;
  why?: string;
  line?: number;
  cause?: "notAssignment" | "quote" | "backslash" | "sharesLine" | "characters";
  outside: boolean;
  git?: "could" | "unknown";
  shMisreads: boolean;
}

export type SecretAct = "add" | "fill" | "replace" | "create";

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
