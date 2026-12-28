/**
 * The model of a local server (AI or voice) to select once its list is read. The current model stays when the list has
 * it. A saved model the list doesn't have stays too, as the first option, so it isn't swapped for another without the
 * user choosing (Claude's own decision); otherwise the list's first model.
 */
export function pickLocalModel(
  ids: string[],
  current: string,
  saved: string | undefined,
): { options: string[]; model: string } {
  if (ids.includes(current)) return { options: ids, model: current };
  if (saved && current === saved) return { options: [saved, ...ids], model: saved };
  return { options: ids, model: ids[0] };
}
