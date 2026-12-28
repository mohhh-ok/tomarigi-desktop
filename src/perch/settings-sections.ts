// A settings window's sections (docs/design/settings-window.md "Settings window"): their order on the left, their names, and
// which one is open (in the URL, and saved so the next open shows it again)
import type { MessageName } from "@/lib/i18n";
import { kvGet, kvPut } from "@/lib/kv";

export interface SectionStore<S extends string> {
  sections: readonly S[];
  /** The left list's words: the same as each section's heading */
  label: Record<S, MessageName>;
  first: S;
  sectionOf: (value: unknown) => S | null;
  load: () => Promise<S>;
  save: (section: S) => Promise<void>;
}

const KEY_SETTINGS_SECTION = "settingsSection";

/** `renamed`: what an earlier version called a section */
export function sectionStore<S extends string>(label: Record<S, MessageName>, first: NoInfer<S>, renamed: Record<string, NoInfer<S>> = {}): SectionStore<S> {
  const sections = Object.keys(label) as S[];
  const sectionOf = (value: unknown): S | null => {
    const name = (typeof value === "string" && renamed[value]) || value;
    return sections.includes(name as S) ? (name as S) : null;
  };
  return {
    sections,
    label,
    first,
    sectionOf,
    load: async () => sectionOf(await kvGet(KEY_SETTINGS_SECTION)) ?? first,
    save: (section) => kvPut(KEY_SETTINGS_SECTION, section),
  };
}

/** The page's URL with the section, so the screen is told by its URL */
export function urlWithSection(href: string, section: string): string {
  const url = new URL(href);
  url.searchParams.set("section", section);
  return url.toString();
}
