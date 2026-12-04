// The concierge's own image for every place that draws the concierge in this window (ConciergeGlyph), loaded once and
// again when another window changes it, so the Garden, the tabs and the Perch line need no new props
import { useSyncExternalStore } from "react";
import { CONCIERGE_IMAGE_SETTING, loadConciergeImage, type ConciergeImage } from "@/lib/concierge-image";
import { onSettingsChanged } from "@/lib/settings-sync";

let current: ConciergeImage | null = null;
let started = false;
const listeners = new Set<() => void>();

function set(next: ConciergeImage | null) {
  current = next;
  for (const l of listeners) l();
}

/** Loads the image again (after this window changed it, or another window told it did) */
export async function reloadConciergeImage(): Promise<void> {
  set(await loadConciergeImage().catch(() => null));
}

/** Sets the image this window just committed, without asking again */
export function setConciergeImage(image: ConciergeImage | null): void {
  set(image);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!started) {
    started = true;
    void reloadConciergeImage();
    onSettingsChanged([CONCIERGE_IMAGE_SETTING], () => void reloadConciergeImage());
  }
  return () => listeners.delete(listener);
}

export function useConciergeImage(): ConciergeImage | null {
  return useSyncExternalStore(subscribe, () => current, () => current);
}
