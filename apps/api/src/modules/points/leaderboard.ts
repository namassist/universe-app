/**
 * Peringkat Operator: a period of settled points, ranked. Pure — the route
 * loads the tallies, this checks the period, orders them and searches them.
 */

import { LEADERBOARD_MAX_DAYS } from "@universe/contracts";

const DAY_MS = 86_400_000;

/** What ranking reads of an operator's tally; the route's rows carry more. */
export type Rankable = {
  employeeId: string;
  nik: string;
  name: string;
  total: number;
  /** The run their last shift in the period ended on. */
  streak: number;
  /** Owes a fit-to-work filing, as the register has it today. */
  ftwObliged: boolean;
  /** Whole minutes; null with no reading in the period. */
  sleepAvgMinutes: number | null;
};

export type Ranked<T> = T & { rank: number };

export type PeriodCheck =
  | { kind: "ok"; from: string; to: string; toExclusive: string }
  /** Not a calendar date (2026-02-30), which `Date` would roll over. */
  | { kind: "invalid" }
  | { kind: "reversed" }
  | { kind: "too-long" };

const parse = (date: string): Date | null => {
  const at = new Date(`${date}T00:00:00Z`);
  /* Year 9999 is out too: the day after its last has no 4-digit year. */
  if (Number.isNaN(at.getTime()) || at.getUTCFullYear() > 9998) return null;
  return at.toISOString().slice(0, 10) === date ? at : null;
};
const iso = (at: Date) => at.toISOString().slice(0, 10);

/**
 * `from`..`to`, both ends counted, as the query reads it: up to the day after
 * `to`. A night shift is filed under the date it began, so a period's last
 * night belongs to it even though it ends the morning after.
 */
export function periodRange(from: string, to: string): PeriodCheck {
  const start = parse(from);
  const end = parse(to);
  if (!start || !end) return { kind: "invalid" };
  const days = (end.getTime() - start.getTime()) / DAY_MS + 1;
  if (days < 1) return { kind: "reversed" };
  if (days > LEADERBOARD_MAX_DAYS) return { kind: "too-long" };
  return {
    kind: "ok",
    from,
    to,
    toExclusive: iso(new Date(end.getTime() + DAY_MS)),
  };
}

/** The calendar month `date` falls in, first day to last. */
export function monthOf(date: string): { from: string; to: string } {
  const [year, month] = date.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(year, month, 0));
  return { from: `${date.slice(0, 7)}-01`, to: iso(last) };
}

/** The sleep that may break a tie: only somebody asked to file is ranked on
    what they filed. Everybody else stands below every reading, level. */
const rankedSleep = (t: Rankable) =>
  t.ftwObliged ? (t.sleepAvgMinutes ?? -1) : -1;

/** Negative when `a` ranks above `b`; 0 is a shared rank. */
const byStanding = (a: Rankable, b: Rankable) =>
  b.total - a.total || b.streak - a.streak || rankedSleep(b) - rankedSleep(a);

/**
 * Highest total first; on equal totals the longer streak; on equal streaks the
 * longer average sleep of those who owe an FTW. Each is something the operator
 * controls, which a count of shifts is not: whether somebody without a
 * standing unit gets one is not theirs to decide (owner, 2026-12-17).
 *
 * Equal on all three is a tie: the same rank, and the next rank skips
 * (1, 1, 3), so nobody is placed above an equal by their name.
 */
export function rankLeaderboard<T extends Rankable>(
  tallies: readonly T[]
): Ranked<T>[] {
  const sorted = [...tallies].sort(
    (a, b) =>
      byStanding(a, b) ||
      a.name.localeCompare(b.name) ||
      a.nik.localeCompare(b.nik)
  );
  const rows: Ranked<T>[] = [];
  for (const [i, tally] of sorted.entries()) {
    const prev = rows[i - 1];
    const tied = prev !== undefined && byStanding(prev, tally) === 0;
    rows.push({ ...tally, rank: tied ? prev.rank : i + 1 });
  }
  return rows;
}

/**
 * The search box: a name, in any case, or any run of NIK digits. It runs on
 * rows already ranked, so it moves nobody's rank.
 */
export function searchLeaderboard<T extends { nik: string; name: string }>(
  rows: readonly T[],
  q: string
): T[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter(
    (r) => r.name.toLowerCase().includes(needle) || r.nik.includes(needle)
  );
}
