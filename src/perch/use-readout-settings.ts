// "Read aloud", its volume and its voice: their state, loading and saving, in every app and window that has them
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t } from "@/lib/i18n";
import {
  cancelSpeech,
  initSystemVoiceBoost,
  setReadoutVoice,
  setVoiceVolume,
  testReadoutVoice,
  type ReadoutTestResult,
} from "@/lib/readout";
import {
  KEY_READOUT_VOICE,
  loadReadoutVoice,
  saveReadoutVoice,
  SYSTEM_VOICE,
  type LocalTtsConfig,
  type ReadoutVoice,
} from "@/lib/readout-voice";
import {
  KEY_VOICE_ENABLED,
  KEY_VOICE_VOLUME,
  loadVoiceEnabled,
  loadVoiceVolume,
  saveVoiceEnabled,
  saveVoiceVolume,
} from "@/lib/settings-store";
import { onSettingsChanged } from "@/lib/settings-sync";

/** `owner`: this window is the one that reads aloud, so it stops when the setting goes off elsewhere. `onOwned` is told of
 * the switch and of each change of the voice there (Tomarigi's menu bar item); one function for as long as the page runs */
export function useReadoutSettings(owner: boolean, onOwned?: (enabled: boolean) => void) {
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceVolume, setVoiceVolumeState] = useState(1);
  // Whether the system voice can go above 100% here (lib/readout.ts initSystemVoiceBoost); undefined until it answers
  const [systemVoiceBoost, setSystemVoiceBoost] = useState<boolean | undefined>(undefined);
  // System voice or a local TTS server (docs/design/readout-voice.md "Readout voice (local TTS server)")
  const [readoutVoice, setReadoutVoiceState] = useState<ReadoutVoice>(SYSTEM_VOICE);
  const readoutVoiceRef = useRef(readoutVoice);
  const voiceEnabledRef = useRef(voiceEnabled);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  /** Applied to this window's module values too (lib/readout.ts), so a sample played in the settings window uses them.
   * Only the owner reports to the menu bar item and stops speech */
  const loadReadout = useCallback(async () => {
    // The boost answer is set in the same render as the volume, so the slider's top and the 100% note don't flip
    const boost = initSystemVoiceBoost();
    const voice = await loadVoiceEnabled();
    const wasOn = voiceEnabledRef.current;
    voiceEnabledRef.current = voice;
    setVoiceEnabled(voice);
    const volume = await loadVoiceVolume();
    const readout = await loadReadoutVoice();
    const systemBoost = await boost;
    setVoiceVolumeState(volume);
    setVoiceVolume(volume);
    readoutVoiceRef.current = readout;
    setReadoutVoiceState(readout);
    setReadoutVoice(readout);
    setSystemVoiceBoost(systemBoost);
    if (owner) {
      // Where the system has no speech engine, the menu item's "available" depends on the voice just set
      onOwned?.(voice);
      if (wasOn && !voice) cancelSpeech();
    }
  }, [owner, onOwned]);

  useEffect(
    () => onSettingsChanged([KEY_VOICE_ENABLED, KEY_VOICE_VOLUME, KEY_READOUT_VOICE], () => void loadReadout()),
    [loadReadout],
  );

  // From the settings checkbox and from the menu bar menu's "Read aloud" item (voice-menu.ts), so both show the same value.
  // voiceEnabledRef is set here too: the menu item works while the window is hidden, and the next readout must see the
  // new value even before React renders again
  const changeVoiceEnabled = useCallback((next: boolean) => {
    voiceEnabledRef.current = next;
    setVoiceEnabled(next);
    void saveVoiceEnabled(next);
    if (owner) onOwned?.(next);
    // OFF is an "I want quiet" action, so speech that is playing or queued stops immediately too (in the owner's
    // window through its reload)
    if (!next) cancelSpeech();
  }, [owner, onOwned]);

  const toggleVoiceEnabled = useCallback(() => changeVoiceEnabled(!voiceEnabledRef.current), [changeVoiceEnabled]);

  // Slider (input shown as 0–100, internal value 0–1). The module variable in lib/readout.ts is read at the
  // "moment" of speaking, so here it is enough to apply it with setVoiceVolume right along with the state
  // update (the volume changes from the next utterance)
  const changeVoiceVolume = useCallback((next: number) => {
    setVoiceVolumeState(next);
    setVoiceVolume(next);
    void saveVoiceVolume(next);
  }, []);

  const applyReadoutVoice = useCallback(async (next: ReadoutVoice) => {
    readoutVoiceRef.current = next;
    setReadoutVoiceState(next);
    setReadoutVoice(next);
    // The menu item's "available" depends on the voice where the system has none
    if (owner) onOwned?.(voiceEnabledRef.current);
    await saveReadoutVoice(next);
  }, [owner, onOwned]);

  /** "System voice" / "Local server". The local config is kept either way */
  const changeReadoutSource = useCallback(
    (source: ReadoutVoice["source"]) => {
      void applyReadoutVoice({ ...readoutVoiceRef.current, source });
      void invoke("log", { line: `[voice] source=${source}` }).catch(() => {});
    },
    [applyReadoutVoice],
  );

  const saveLocalTts = useCallback(
    (local: LocalTtsConfig) => {
      void applyReadoutVoice({ source: "local", local });
      void invoke("log", { line: `[voice] saved local kind=${local.kind}` }).catch(() => {});
    },
    [applyReadoutVoice],
  );

  const removeLocalTts = useCallback(() => {
    void applyReadoutVoice({ source: readoutVoiceRef.current.source });
    void invoke("log", { line: "[voice] deleted local" }).catch(() => {});
  }, [applyReadoutVoice]);

  const runTtsTest = useCallback(
    (config: LocalTtsConfig): Promise<ReadoutTestResult> =>
      testReadoutVoice(config, t(config.kind === "voicevox" ? "readoutTestSampleJa" : "readoutTestSample")),
    [],
  );

  return {
    voiceEnabled,
    voiceEnabledRef,
    voiceVolume,
    systemVoiceBoost,
    readoutVoice,
    loadReadout,
    changeVoiceEnabled,
    toggleVoiceEnabled,
    changeVoiceVolume,
    changeReadoutSource,
    saveLocalTts,
    removeLocalTts,
    runTtsTest,
  };
}
