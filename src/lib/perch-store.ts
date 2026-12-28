// Settings of the window with the birds alone: the chirps, the concierge's look and the open tab. The others are in
// settings-store.ts
import { kvGet, kvPut } from "./kv";
import { loadVolume } from "./settings-store";
import { CONCIERGE_LOOKS, DEFAULT_CONCIERGE_LOOK, type ConciergeLook } from "./concierge-look";

export const KEY_MUTED = "muted";
export const KEY_CHIRP_VOLUME = "chirpVolume";
export const KEY_CONCIERGE_LOOK = "conciergeLook";
const KEY_OPEN_TAB = "openTab";

/** Mute setting for chirps. Sound is on by default */
export async function loadMuted(): Promise<boolean> {
  return (await kvGet(KEY_MUTED)) === true;
}

export async function saveMuted(muted: boolean): Promise<void> {
  await kvPut(KEY_MUTED, muted);
}

export const loadChirpVolume = () => loadVolume(KEY_CHIRP_VOLUME, "chirp");
export const saveChirpVolume = (volume: number) => kvPut(KEY_CHIRP_VOLUME, volume);

/** The concierge's look (docs/design/concierge.md "Concierge"). A saved value that isn't one of the looks falls back to the default */
export async function loadConciergeLook(): Promise<ConciergeLook> {
  const saved = await kvGet(KEY_CONCIERGE_LOOK);
  return CONCIERGE_LOOKS.includes(saved as ConciergeLook) ? (saved as ConciergeLook) : DEFAULT_CONCIERGE_LOOK;
}

export async function saveConciergeLook(look: ConciergeLook): Promise<void> {
  await kvPut(KEY_CONCIERGE_LOOK, look);
}

/** The open tab (docs/design/concierge.md "Concierge"), opened again after a relaunch. What was saved, as is: the caller reads it
 * (tabOf in perch/concierge-tab.ts) */
export async function loadOpenTab(): Promise<unknown> {
  return kvGet(KEY_OPEN_TAB);
}

export async function saveOpenTab(tab: string): Promise<void> {
  await kvPut(KEY_OPEN_TAB, tab);
}
