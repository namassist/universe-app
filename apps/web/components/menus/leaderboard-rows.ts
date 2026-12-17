/**
 * Peringkat Operator's table helpers. Pure, so they test without a
 * browser (`leaderboard-rows.test.ts`).
 */

import { fmt } from "@/lib/i18n/fmt";
import type { Dict } from "@/lib/i18n/id";

/** A point total as the board prints it: "+25", "−15" (a true minus), "0". */
export function signedPoints(points: number): string {
  if (points > 0) return `+${points}`;
  if (points < 0) return `−${Math.abs(points)}`;
  return "0";
}

/** Operated over rostered shifts, as counted: "20/27". */
export function operationRatio(operated: number, shifts: number): string {
  return `${operated}/${shifts}`;
}

/** A whole percentage; null when there is nothing to take it of. */
export function percentOf(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 100);
}

/** Minutes as hours and minutes ("7 j 24 m"), so the minute that broke a tie
    is visible; null with no reading. */
export function sleepDuration(minutes: number | null, t: Dict): string | null {
  if (minutes === null) return null;
  return fmt(t.lbSleepDuration, {
    h: Math.floor(minutes / 60),
    m: minutes % 60,
  });
}

/** A row's average sleep as it is shown. `exempt` marks the dash of somebody
    who owes no FTW, which says so. */
export function sleepFigure(
  row: { ftwObliged: boolean; sleepAvgMinutes: number | null },
  t: Dict
): { text: string; exempt: boolean } {
  return {
    text: sleepDuration(row.sleepAvgMinutes, t) ?? "—",
    exempt: !row.ftwObliged,
  };
}

/** The units a row shows, and the ones behind its "+x". */
export function splitUnits<T>(
  units: readonly T[],
  max = 3
): { shown: T[]; rest: T[] } {
  return { shown: units.slice(0, max), rest: units.slice(max) };
}

/** The first three rows as the podium stands them: second, first, third. */
export function podiumOrder<T>(rows: readonly T[]): T[] {
  const [first, second, third] = rows;
  return [second, first, third].filter((r): r is T => r !== undefined);
}

export type PodiumGap = { kind: "lead" | "behind"; points: number };

/**
 * What a podium place says about the distance between places: the winner's
 * lead over second, everyone else's distance to first. Nothing when there is
 * no distance to state — a shared first place, or a winner standing alone.
 * `top` is the board in rank order.
 */
export function podiumGap(
  row: { rank: number; total: number },
  top: readonly { rank: number; total: number }[]
): PodiumGap | null {
  const [leader, next] = top;
  if (!leader) return null;
  if (row.rank === 1) {
    const lead = next ? row.total - next.total : 0;
    return lead > 0 ? { kind: "lead", points: lead } : null;
  }
  const behind = leader.total - row.total;
  return behind > 0 ? { kind: "behind", points: behind } : null;
}

type UnitTab = { id: string; name: string };

/**
 * The unit-type tabs: the types this board has points on, plus the one held
 * when it has none here. A department change keeps the tab picked (owner,
 * 2026-11-01), and a tab that vanished would leave the table filtered by a
 * type nobody can see — so it stays, over an empty board.
 */
export function boardTabs(
  types: readonly UnitTab[],
  held: UnitTab | null
): UnitTab[] {
  if (!held || types.some((t) => t.id === held.id)) return [...types];
  return [...types, held];
}
