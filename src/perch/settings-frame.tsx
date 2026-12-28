// What the settings window is in either app (docs/design/settings-window.md "Settings window"): the sections' names at the
// left, the open one at the right, and what the window does whichever section shows
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { primeAudio } from "@/lib/audio-context";
import { hostPlatform } from "@/lib/host-platform";
import { urlWithSection, type SectionStore } from "./settings-sections";

const isMac = hostPlatform(navigator) === "mac";

/** The open section, null until the saved one is read. `app`: the name in the title bar */
export function useSettingsSection<S extends string>(store: SectionStore<S>, app: string): [S | null, (next: S) => void] {
  const params = new URLSearchParams(location.search);
  const [section, setSectionState] = useState<S | null>(() => store.sectionOf(params.get("section")));

  const setSection = useCallback((next: S) => {
    setSectionState(next);
    history.replaceState(null, "", urlWithSection(location.href, next));
    void store.save(next).catch(() => {});
  }, [store]);

  useEffect(() => {
    if (!section) void store.load().then(setSection, () => setSection(store.first));
    // The title bar in the UI language
    const title = `${t("tabSettingsLabel")} — ${app}`;
    void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title)).catch(() => {});
    document.title = title;
  }, []);

  // Opened again at a section (the menu bar's update item, the Concierge tab's "set up AI")
  useEffect(() => {
    let stop: (() => void) | undefined;
    let stopped = false;
    void import("@/lib/window-events")
      .then(({ listenHere }) => listenHere<string>("settings-section", (e) => {
        const next = store.sectionOf(e.payload);
        if (next) setSection(next);
      }))
      .then((f) => (stopped ? f() : (stop = f)))
      .catch(() => {});
    return () => {
      stopped = true;
      stop?.();
    };
  }, [store, setSection]);

  // ?scrollTo=<class name> scrolls to that element (for screenshots; TOMARIGI_QUERY in the README)
  useEffect(() => {
    const target = params.get("scrollTo");
    if (!section || !target || !/^[\w-]+$/.test(target)) return;
    requestAnimationFrame(() => document.querySelector(`.${target}`)?.scrollIntoView({ block: "center" }));
  }, [section]);

  // Cmd+W (Ctrl+W) closes the window, as in other apps' settings windows
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === "w") {
        e.preventDefault();
        void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().close()).catch(() => {});
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // The sound previews and the readout sample play in this window
  useEffect(() => {
    const unlock = () => primeAudio();
    document.addEventListener("pointerdown", unlock, { once: true });
    return () => document.removeEventListener("pointerdown", unlock);
  }, []);

  return [section, setSection];
}

export function SettingsFrame<S extends string>({
  store,
  section,
  onSection,
  navFoot,
  dialog,
  children,
}: {
  store: SectionStore<S>;
  section: S | null;
  onSection: (next: S) => void;
  // Under the sections' names
  navFoot?: ReactNode;
  dialog?: ReactNode;
  children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  // Each section starts at its top
  useEffect(() => {
    contentRef.current?.scrollTo(0, 0);
  }, [section]);
  return (
    <main className="settings-page">
      <nav className="settings-nav" aria-label={t("tabSettingsLabel")}>
        {store.sections.map((id) => (
          <button
            key={id}
            type="button"
            className={id === section ? "settings-nav-item active" : "settings-nav-item"}
            aria-current={id === section ? "page" : undefined}
            onClick={() => onSection(id)}
          >
            {t(store.label[id])}
          </button>
        ))}
        {navFoot}
      </nav>
      <div className="settings-content" ref={contentRef}>
        <div className="settings-panel">{children}</div>
      </div>
      {dialog}
    </main>
  );
}
