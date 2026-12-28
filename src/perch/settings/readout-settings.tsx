// Reading aloud, its volume and its voice, in either app's settings
import { t } from "@/lib/i18n";
import { readoutAvailable, speechAvailable, volumeBoostAvailable } from "@/lib/readout";
import { speechSynthesisVolume } from "@/lib/readout-voice";
import { maxVolumePercent } from "@/lib/settings-checks";
import type { useReadoutSettings } from "../use-readout-settings";
import { ReadoutVoiceSettings } from "./readout-voice-settings";

export type ReadoutState = Pick<
  ReturnType<typeof useReadoutSettings>,
  | "voiceEnabled"
  | "voiceVolume"
  | "systemVoiceBoost"
  | "readoutVoice"
  | "toggleVoiceEnabled"
  | "changeVoiceVolume"
  | "changeReadoutSource"
  | "saveLocalTts"
  | "removeLocalTts"
  | "runTtsTest"
>;

export function ReadoutSettings({ readout }: { readout: ReadoutState }) {
  const { voiceEnabled, voiceVolume, systemVoiceBoost, readoutVoice } = readout;
  // Readout is off where nothing can speak: no speechSynthesis and no local TTS server chosen
  const canSpeak = readoutAvailable();
  const systemCanSpeak = speechAvailable();
  // Above 100% only where the chosen voice can get louder; elsewhere a saved value above it shows and plays as 100%
  const boostable = volumeBoostAvailable(readoutVoice, systemVoiceBoost === true);
  // Before the app has asked, the note isn't shown: it would flash on where the answer is yes
  const capped = !boostable && systemVoiceBoost !== undefined;
  const shownVoiceVolume = Math.round((boostable ? voiceVolume : speechSynthesisVolume(voiceVolume)) * 100);
  return (
    <>
      <label className="voice-enable-row">
        <input type="checkbox" checked={voiceEnabled && canSpeak} disabled={!canSpeak} onChange={readout.toggleVoiceEnabled} />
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
          onChange={(e) => readout.changeVoiceVolume(Number(e.target.value) / 100)}
        />
        <span className="volume-value">{shownVoiceVolume}%</span>
      </label>
      {canSpeak && capped && <p className="settings-subrow settings-note">{t("voiceVolumeCapped")}</p>}
      {/* Not dimmed while "Read aloud" is off: the sample can be played before turning it on, and where the system has
          no speech engine, choosing a local server is what lets it be turned on */}
      <ReadoutVoiceSettings
        open
        voice={readoutVoice}
        readAloud={voiceEnabled}
        onSource={readout.changeReadoutSource}
        onSave={readout.saveLocalTts}
        onDelete={readout.removeLocalTts}
        onTest={readout.runTtsTest}
      />
    </>
  );
}
