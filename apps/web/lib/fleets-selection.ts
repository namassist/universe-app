/**
 * The Setting Fleet list's ticks. They outlast the page, search and filters
 * they were made under, so each keeps what names it rather than relying on a
 * read that may not hold it: a formation can be listed, and ticked, after the
 * selection list was last fetched.
 */

/** The leader code each ticked formation's row showed, by formation id. */
export type FleetSelection = ReadonlyMap<string, string>;

type Listed = { id: string; leaderCode: string };

/**
 * Every ticked formation, by leader code: what the bulk delete counts, names
 * and deletes. The selection list's code wins over the row's, being the one a
 * change of leader reaches.
 */
export function tickedFormations(
  sel: FleetSelection,
  formations: readonly Listed[]
): Listed[] {
  const current = new Map(formations.map((f) => [f.id, f.leaderCode]));
  return [...sel]
    .map(([id, code]) => ({ id, leaderCode: current.get(id) ?? code }))
    .sort((a, b) => a.leaderCode.localeCompare(b.leaderCode));
}

/**
 * The ticks left after the selection list was read again. A formation it had
 * and has no longer was disbanded elsewhere; one it never had is only newer
 * than the read. `sel` itself when nothing goes.
 */
export function withoutDisbanded(
  sel: FleetSelection,
  before: readonly Listed[],
  after: readonly Listed[]
): FleetSelection {
  const still = new Set(after.map((f) => f.id));
  const gone = before.filter((f) => !still.has(f.id) && sel.has(f.id));
  if (!gone.length) return sel;
  const next = new Map(sel);
  for (const { id } of gone) next.delete(id);
  return next;
}
