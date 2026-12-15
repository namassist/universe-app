import type { Dict } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/fmt";

/**
 * The line under a history entry, naming who made it when that is known.
 *
 * Both history drawers (a unit's status and its standing operators) say it
 * the same way: what the entry says, then "· oleh <name>". An entry with no
 * actor (one older than #204, or one no person made) says only what it says:
 * there is no "unknown", because a placeholder would claim a fact the trail
 * does not hold.
 */
export function withActor(
  t: Dict,
  text: string,
  actorName: string | null
): string {
  return actorName ? fmt(t.histWithActor, { text, name: actorName }) : text;
}
