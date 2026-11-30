/**
 * Two small facts the board's cards carry for the phone (owner, 2026-11-30):
 * when a hand placement was made, and the clock an FTW was filed at. Pure, so
 * the tests never have to arrange a board or a clock.
 */

export type PlacementRow = {
  unitId: string;
  employeeId: string | null;
  placedAt: Date;
};

const keyOf = (unitId: string, employeeId: string) => `${unitId}|${employeeId}`;

/**
 * The placement that stands for each person on each unit, as an ISO instant.
 *
 * The latest one, in whatever order the rows arrive: an earlier placement may
 * have been undone and redone, and `/me/shift` reads it the same way. A cleared
 * slot (`employeeId` null) names nobody, so it is no one's placement.
 */
export function latestPlacements(rows: PlacementRow[]): Map<string, string> {
  const latest = new Map<string, Date>();
  for (const row of rows) {
    if (!row.employeeId) continue;
    const key = keyOf(row.unitId, row.employeeId);
    const seen = latest.get(key);
    if (!seen || row.placedAt > seen) latest.set(key, row.placedAt);
  }
  return new Map([...latest].map(([key, at]) => [key, at.toISOString()]));
}

/** When this seat was placed by hand, or null for any seat that was not. */
export function placedAtOf(
  slot: {
    unitId: string;
    employeeId: string | null;
    source: "plan" | "spare" | "manual" | null;
  },
  latest: Map<string, string>
): string | null {
  if (slot.source !== "manual" || !slot.employeeId) return null;
  return latest.get(keyOf(slot.unitId, slot.employeeId)) ?? null;
}

/** "HH:MM" from a reading's "HH:MM:SS", the form every other gate is told in. */
export const clockOf = (time: string | null): string | null =>
  time ? time.slice(0, 5) : null;
