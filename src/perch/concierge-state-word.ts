import { t } from "@/lib/i18n";
import type { ConciergeStatus } from "@/lib/concierge-status";
import type { BirdState } from "@/lib/sessions";
import { stateLabel } from "./bird-glyph";

// The birds' own state words (docs/design/bird-states.md "Bird states"), so a state reads the same in the Concierge and
// Requests tabs as at the bird. From the concierge's status, not the view's state: a done session that is continuing is
// working here. Partly done has no bird word (the bird of such a session says its watching word), so it has its own
const BIRD_STATE_OF: Record<ConciergeStatus, BirdState | null> = {
  reply: "waiting",
  result: null,
  done: "done",
  working: "working",
};

export function conciergeStateWord(status: ConciergeStatus, watching?: true): string {
  const bird = BIRD_STATE_OF[status];
  return bird === null ? t("conciergeSummaryResult") : stateLabel(bird, false, watching);
}
