import { useCallback } from "react";
import { MdVolumeUp } from "react-icons/md";
import { t } from "@/lib/i18n";
import { primeAudio } from "@/lib/audio-context";
import { chirpDone, chirpWaiting } from "@/lib/chirp";
import { readoutAvailable, speechAvailable, volumeBoostAvailable, type ReadoutTestResult } from "@/lib/readout";
import { maxVolumePercent } from "@/lib/settings-checks";
import { speechSynthesisVolume, type LocalTtsConfig, type ReadoutVoice } from "@/lib/readout-voice";
import { EVENT, EventIcon } from "../event-kind";
import { ReadoutVoiceSettings } from "./readout-voice-settings";

/** Notify with sound (its volume and previews), read aloud (its volume) and the readout voice.
 * The two notification toggles share one pattern: "parent checkbox + sub-rows directly below".
 * "Notify with sound" is the inverse of muted, the same state as the floating window's mute button.
 * The chirp volume is independent of the readout volume (the same idea as separate SE/BGM volumes in games) */
export function SoundSettings({
  open,
  muted,
  chirpVolume,
  voiceEnabled,
  voiceVolume,
  systemVoiceBoost,
  readoutVoice,
  onToggleMuted,
  onChirpVolume,
  onToggleVoice,
  onVoiceVolume,
  onReadoutSource,
  onSaveLocalTts,
  onDeleteLocalTts,
  onTestTts,
}: {
  open: boolean;
  muted: boolean;
  chirpVolume: number;
  voiceEnabled: boolean;
  voiceVolume: number;
  /** Whether the system voice can go above 100% here; undefined until the app has asked */
  systemVoiceBoost: boolean | undefined;
  readoutVoice: ReadoutVoice;
  onToggleMuted: () => void;
  onChirpVolume: (volume: number) => void;
  onToggleVoice: () => void;
  onVoiceVolume: (volume: number) => void;
  onReadoutSource: (source: ReadoutVoice["source"]) => void;
  onSaveLocalTts: (config: LocalTtsConfig) => void;
  onDeleteLocalTts: () => void;
  onTestTts: (config: LocalTtsConfig) => Promise<ReadoutTestResult>;
}) {
  // Readout is off where nothing can speak: no speechSynthesis and no local TTS server chosen
  const canSpeak = readoutAvailable();
  const systemCanSpeak = speechAvailable();
  // Above 100% only where the chosen voice can get louder; elsewhere a saved value above it shows and plays as 100%
  const boostable = volumeBoostAvailable(readoutVoice, systemVoiceBoost === true);
  // Before the app has asked, the note isn't shown: it would flash on where the answer is yes
  const capped = !boostable && systemVoiceBoost !== undefined;
  const shownVoiceVolume = Math.round((boostable ? voiceVolume : speechSynthesisVolume(voiceVolume)) * 100);
  // Preview the chirps one by one (played in a row, you can't tell which sound is which state)
  const preview = useCallback((chirp: () => void) => {
    primeAudio();
    chirp();
  }, []);
  return (
    <div className="voice-controls">
      <label className="voice-enable-row">
        <input type="checkbox" checked={!muted} onChange={onToggleMuted} />
        {t("soundEnableLabel")}
      </label>
      {/* Not disabled while muted: "set the volume while previewing, then turn it on" */}
      <label className="settings-subrow volume-row">
        {t("voiceVolumeLabel")}
        <input
          type="range"
          className="volume-slider"
          min={0}
          max={maxVolumePercent("chirp")}
          value={Math.round(chirpVolume * 100)}
          onChange={(e) => onChirpVolume(Number(e.target.value) / 100)}
        />
        <span className="volume-value">{Math.round(chirpVolume * 100)}%</span>
      </label>
      {/* Previewing is "listening to decide whether to turn it on", so it isn't disabled while muted.
          Sounds fire on events, so the labels come from the event side (state labels wouldn't match) */}
      <div className="settings-subrow sound-preview-row">
        <button className="small" onClick={() => preview(chirpDone)}>
          <MdVolumeUp size={14} className="preview-mic" />
          <EventIcon kind="done" size={18} /> {EVENT.done.label}
        </button>
        <button className="small" onClick={() => preview(chirpWaiting)}>
          <MdVolumeUp size={14} className="preview-mic" />
          <EventIcon kind="waiting" size={18} /> {EVENT.waiting.label}
        </button>
      </div>
      <label className="voice-enable-row">
        <input type="checkbox" checked={voiceEnabled && canSpeak} disabled={!canSpeak} onChange={onToggleVoice} />
        {t("voiceEnableLabel")}
      </label>
      {!systemCanSpeak && <p className="settings-subrow settings-note">{t("voiceUnavailable")}</p>}
      {/* The volume is kept while "Read aloud" is off; it is only disabled then, its value doesn't change */}
      <label className="settings-subrow volume-row">
        {t("voiceVolumeLabel")}
        <input
          type="range"
          className="volume-slider"
          min={0}
          max={boostable ? maxVolumePercent("voice") : 100}
          value={shownVoiceVolume}
          disabled={!voiceEnabled || !canSpeak}
          onChange={(e) => onVoiceVolume(Number(e.target.value) / 100)}
        />
        <span className="volume-value">{shownVoiceVolume}%</span>
      </label>
      {canSpeak && capped && <p className="settings-subrow settings-note">{t("voiceVolumeCapped")}</p>}
      {/* Not dimmed while "Read aloud" is off: the sample can be played before turning it on, and where the system has
          no speech engine, choosing a local server is what lets it be turned on */}
      <ReadoutVoiceSettings
        open={open}
        voice={readoutVoice}
        readAloud={voiceEnabled}
        onSource={onReadoutSource}
        onSave={onSaveLocalTts}
        onDelete={onDeleteLocalTts}
        onTest={onTestTts}
      />
    </div>
  );
}
