import { useCallback } from "react";
import { MdVolumeUp } from "react-icons/md";
import { t } from "@/lib/i18n";
import { primeAudio } from "@/lib/audio-context";
import { chirpDone, chirpWaiting } from "@/lib/chirp";
import { maxVolumePercent } from "@/lib/settings-checks";
import { EVENT, EventIcon } from "../event-kind";
import { ReadoutSettings, type ReadoutState } from "./readout-settings";

/** Notify with sound (its volume and previews), read aloud (its volume) and the readout voice.
 * The two notification toggles share one pattern: "parent checkbox + sub-rows directly below".
 * "Notify with sound" is the inverse of muted, the same state as the floating window's mute button.
 * The chirp volume is independent of the readout volume (the same idea as separate SE/BGM volumes in games) */
export function SoundSettings({
  muted,
  chirpVolume,
  readout,
  onToggleMuted,
  onChirpVolume,
}: {
  muted: boolean;
  chirpVolume: number;
  readout: ReadoutState;
  onToggleMuted: () => void;
  onChirpVolume: (volume: number) => void;
}) {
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
      <ReadoutSettings readout={readout} />
    </div>
  );
}
