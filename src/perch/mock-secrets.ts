// Reports with secret fields for the browser mock (docs/design/reports.md "Secret fields (#85)"): `mockReport=secrets`
// (the usual ones), `secrets-odd` (what stops a save, several cautions at once) and `secrets-withdrawn`. The paths and
// what a save does are made up; nothing is written
import { uiIsJapanese } from "@/lib/i18n";
import type { SecretFiles } from "@/lib/report-secret-saving";
import type { SecretAct, SecretLook } from "@/lib/report-secrets";

export type MockSecretsKind = "secrets" | "secrets-odd" | "secrets-withdrawn";

const MOCK_SAVE_MS = 200;
const HOME = "/Users/mika";

interface MockField extends Partial<Omit<SecretLook, "label" | "file" | "key">> {
  ja: string;
  en: string;
  file: string;
  key: string;
  // What pressing Save answers instead of saving
  stops?: "failed" | "changed";
}

const add = { act: "add" as SecretAct };

const USUAL: MockField[] = [
  { ja: "決済サービスのテスト用シークレットキー（sk_test_ で始まる文字）", en: "The payment service's test secret key (starts with sk_test_)", file: "~/work/shop/.env.local", key: "PAYMENT_SECRET_KEY", ...add },
  { ja: "メール送信サービスの API キー", en: "The mail service's API key", file: "~/work/shop/.env.local", key: "MAIL_API_KEY", act: "replace" },
];

const ODD: MockField[] = [
  { ja: "通知用のトークン", en: "The token for notifications", file: "~/work/shared/settings/notify.env", key: "NOTIFY_TOKEN", act: "create", outside: true, git: "could", shMisreads: true },
  { ja: "管理画面のパスワード", en: "The admin page's password", file: "~/work/shop/.env", key: "ADMIN_PASSWORD", act: "fill", git: "unknown", stops: "failed" },
  { ja: "地図サービスの API キー", en: "The map service's API key", file: "~/work/shop/.env", key: "MAP_API_KEY", ...add, stops: "changed" },
  { ja: "データベースのパスワード", en: "The database's password", file: "~/work/shop/db.env", key: "DB_PASSWORD", why: "notKeyValue", line: 12, cause: "quote" },
  { ja: "検索サービスのキー", en: "The search service's key", file: ".env", key: "SEARCH_KEY", why: "relativePath" },
  { ja: "社内ツールのトークン", en: "The in-house tool's token", file: "~/work/tool/.env", key: "TOOL_TOKEN", why: "hardLink" },
];

const fieldsOf = (kind: MockSecretsKind) => (kind === "secrets-odd" ? ODD : USUAL);

export function mockSecretsReport(kind: MockSecretsKind): { title: string; markdown: string } {
  const ja = uiIsJapanese();
  const markers = fieldsOf(kind).map((f) => `:secret[${ja ? f.ja : f.en}]{file="${f.file}" key="${f.key}"}`);
  if (kind === "secrets-odd") return { title: ja ? "鍵の入力" : "Keys to enter", markdown: `# ${ja ? "鍵の入力" : "Keys to enter"}\n\n${markers.join("\n\n")}\n` };
  const [title, before, then] = ja
    ? ["決済のテストに使う鍵", "決済とメール送信をつなぐところまでできました。動かして確かめるのに、次の 2 つの鍵が要ります。", "入れてもらったら、テスト用のカードで注文を 1 件通し、確認のメールが届くかを見ます。"]
    : ["Keys for testing payments", "Payments and mail are connected. To run it and check, these two keys are needed.", "Once they are in, I will place one order with a test card and see that the confirmation mail arrives."];
  return { title, markdown: `# ${title}\n\n${before}\n\n${markers.join("\n\n")}\n\n${then}\n` };
}

const states = new Map<string, SecretFiles>();

// For tools/report-secret-check.mjs: a save that begins after `mock-secret-hold` ends only after `mock-secret-release`
let held: Promise<void> | undefined;
window.addEventListener("mock-secret-hold", () => {
  held = new Promise((done) => window.addEventListener("mock-secret-release", () => done(), { once: true }));
});

/** One for each mock report, so what was saved is still so when its row is shown again */
export function mockSecrets(id: string, kind: MockSecretsKind): SecretFiles {
  const known = states.get(id);
  if (known) return known;
  const ja = uiIsJapanese();
  const looks = fieldsOf(kind).map(({ ja: jaLabel, en, stops: _, ...f }): SecretLook => ({
    saved: kind === "secrets-withdrawn" && f.key === "MAIL_API_KEY",
    outside: false,
    shMisreads: false,
    ...(f.why === "relativePath" ? {} : { path: f.file.replace("~", HOME) }),
    ...f,
    label: ja ? jaLabel : en,
  }));
  const fields = () => looks.map((l) => ({ ...l }));
  const state: SecretFiles = {
    look: async () => fields(),
    save: async (field) => {
      await new Promise((done) => setTimeout(done, MOCK_SAVE_MS));
      await held;
      const stops = fieldsOf(kind)[field].stops;
      if (stops === "changed" && looks[field].act === "add") {
        looks[field].act = "replace";
        return { saved: false, why: "changed", fields: fields() };
      }
      if (stops === "failed") return { saved: false, why: "failed", fields: fields() };
      looks[field] = { ...looks[field], saved: true, act: "replace" };
      return { saved: true, fields: fields() };
    },
  };
  // For tools/report-secret-check.mjs: the first field's file is a link that someone points elsewhere
  window.addEventListener("mock-secret-moved", () => (looks[0].path = `${HOME}/elsewhere/.env`));
  states.set(id, state);
  return state;
}
