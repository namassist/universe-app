/**
 * Positions as a filter's choices. 479 positions share 432 names across the
 * departments, so a name alone does not say which one is meant; the choice is
 * the position's id, and a shared name carries its department.
 */

export type PositionChoice = { id: string; name: string; department: string };

/**
 * The position picker's options. Two departments may each have a position of
 * the same name; only those get their department beside the name, so the
 * common case reads as before.
 */
export function positionOptions(
  positions: readonly PositionChoice[]
): { value: string; label: string }[] {
  const seen = new Map<string, number>();
  for (const p of positions) seen.set(p.name, (seen.get(p.name) ?? 0) + 1);
  return positions.map((p) => ({
    value: p.id,
    label:
      seen.get(p.name)! > 1 && p.department
        ? `${p.name} · ${p.department}`
        : p.name,
  }));
}
